import { HttpService, LogService } from "@rbxts/services";
import State from "../State";

const StudioTestService = game.GetService("StudioTestService");
const ServerScriptService = game.GetService("ServerScriptService");
const ScriptEditorService = game.GetService("ScriptEditorService");

const STOP_SIGNAL = "__MCP_STOP__";
const NAV_SIGNAL = "__MCP_NAV__";
const NAV_RESULT = "__MCP_NAV_RESULT__";

interface OutputEntry {
	message: string;
	messageType: string;
	timestamp: number;
}

let testRunning = false;
let outputBuffer: OutputEntry[] = [];
let logConnection: RBXScriptConnection | undefined;
let testResult: unknown;
let testError: string | undefined;
let stopListenerScript: Script | undefined;
let navResultCallback: ((json: string) => void) | undefined;

function getActiveServerUrl(): string {
	for (const conn of State.getConnections()) {
		if (conn.isActive) return conn.serverUrl;
	}
	return State.getActiveConnection().serverUrl;
}

function buildCommandListenerSource(serverUrl: string): string {
	return `local LogService = game:GetService("LogService")
local StudioTestService = game:GetService("StudioTestService")
local PathfindingService = game:GetService("PathfindingService")
local Players = game:GetService("Players")
local HttpService = game:GetService("HttpService")
local SERVER_URL = "${serverUrl}"
local INSTANCE_ID = HttpService:GenerateGUID(false)
local NAV_SIG = "${NAV_SIGNAL}"
local NAV_RES = "${NAV_RESULT}"
local outputBuffer = {}
local routes = {
	"/api/stop-playtest",
	"/api/get-playtest-output",
	"/api/get-playtest-targets",
	"/api/character-navigation",
}

local function encode(value)
	local ok, encoded = pcall(function()
		return HttpService:JSONEncode(value)
	end)
	if ok then return encoded end
	return "{}"
end

local function requestAsync(method, path, body)
	local request = {
		Url = SERVER_URL .. path,
		Method = method,
		Headers = { ["Content-Type"] = "application/json" },
	}
	if body ~= nil then
		request.Body = encode(body)
	end
	return pcall(function()
		return HttpService:RequestAsync(request)
	end)
end

local function postReady()
	requestAsync("POST", "/ready", {
		instanceId = INSTANCE_ID,
		role = "server",
		pluginVersion = "__VERSION__",
		protocolVersion = 1,
		variant = "main",
		readOnly = false,
		capabilities = { "core.write.v1", "playtest.orchestration.v1" },
		routes = routes,
	})
end

local function postResponse(requestId, response)
	requestAsync("POST", "/response", {
		requestId = requestId,
		response = response,
	})
end

local function appendOutput(msg, messageType)
	table.insert(outputBuffer, {
		message = tostring(msg),
		messageType = messageType and messageType.Name or "MessageOutput",
		timestamp = os.clock(),
	})
	while #outputBuffer > 200 do
		table.remove(outputBuffer, 1)
	end
end

local function resolveTarget(d)
	if d.instancePath then
		local parts = string.split(d.instancePath, ".")
		local cur = game
		for i = 2, #parts do
			cur = cur:FindFirstChild(parts[i])
			if not cur then
				return nil, "instance_not_found"
			end
		end
		if cur:IsA("BasePart") then return cur.Position end
		if cur:IsA("Model") and cur.PrimaryPart then return cur.PrimaryPart.Position end
		return cur:GetPivot().Position
	end
	return Vector3.new(d.x or 0, d.y or 0, d.z or 0)
end

local function navigate(d)
	local ps = Players:GetPlayers()
	if #ps == 0 then
		return { success = false, error = "no_players" }
	end
	local char = ps[1].Character or ps[1].CharacterAdded:Wait()
	local hum = char:FindFirstChildOfClass("Humanoid")
	local root = char:FindFirstChild("HumanoidRootPart")
	if not hum or not root then
		return { success = false, error = "no_humanoid" }
	end
	local target, targetErr = resolveTarget(d)
	if not target then
		return { success = false, error = targetErr }
	end
	local path = PathfindingService:CreatePath({ AgentRadius = 2, AgentHeight = 5, AgentCanJump = true })
	local pok = pcall(function()
		path:ComputeAsync(root.Position, target)
	end)
	local method = "direct"
	if pok and path.Status == Enum.PathStatus.Success then
		method = "pathfinding"
		for _, wp in ipairs(path:GetWaypoints()) do
			hum:MoveTo(wp.Position)
			if wp.Action == Enum.PathWaypointAction.Jump then hum.Jump = true end
			hum.MoveToFinished:Wait()
		end
	else
		hum:MoveTo(target)
		hum.MoveToFinished:Wait()
	end
	local fp = root.Position
	return { success = true, method = method, position = { fp.X, fp.Y, fp.Z } }
end

local function handleRequest(requestId, request)
	local endpoint = request.endpoint
	local data = request.data or {}
	if endpoint == "/api/stop-playtest" then
		postResponse(requestId, {
			success = true,
			output = outputBuffer,
			outputCount = #outputBuffer,
			message = "Playtest stop requested on server target.",
		})
		task.defer(function()
			pcall(function()
				StudioTestService:EndTest("stopped_by_mcp")
			end)
		end)
	elseif endpoint == "/api/get-playtest-output" then
		postResponse(requestId, {
			success = true,
			isRunning = true,
			output = outputBuffer,
			outputCount = #outputBuffer,
		})
	elseif endpoint == "/api/get-playtest-targets" then
		postResponse(requestId, {
			success = true,
			role = "server",
			isRunning = true,
			outputCount = #outputBuffer,
		})
	elseif endpoint == "/api/character-navigation" then
		if data.waitForCompletion == false then
			task.spawn(function()
				navigate(data)
			end)
			postResponse(requestId, { success = true, message = "Navigation command sent" })
		else
			postResponse(requestId, navigate(data))
		end
	else
		postResponse(requestId, { error = "Unknown endpoint: " .. tostring(endpoint) })
	end
end

LogService.MessageOut:Connect(function(msg)
	appendOutput(msg, nil)
	if msg == "${STOP_SIGNAL}" then
		pcall(function() StudioTestService:EndTest("stopped_by_mcp") end)
	elseif string.sub(msg, 1, #NAV_SIG + 1) == NAV_SIG .. ":" then
		local json = string.sub(msg, #NAV_SIG + 2)
		task.spawn(function()
			local ok, d = pcall(function() return HttpService:JSONDecode(json) end)
			if not ok or not d then
				print(NAV_RES .. ':{"success":false,"error":"parse_error"}')
				return
			end
			local ps = Players:GetPlayers()
			if #ps == 0 then
				print(NAV_RES .. ':{"success":false,"error":"no_players"}')
				return
			end
			local char = ps[1].Character or ps[1].CharacterAdded:Wait()
			local hum = char:FindFirstChildOfClass("Humanoid")
			local root = char:FindFirstChild("HumanoidRootPart")
			if not hum or not root then
				print(NAV_RES .. ':{"success":false,"error":"no_humanoid"}')
				return
			end
			local target
			if d.instancePath then
				local parts = string.split(d.instancePath, ".")
				local cur = game
				for i = 2, #parts do
					cur = cur:FindFirstChild(parts[i])
					if not cur then
						print(NAV_RES .. ':{"success":false,"error":"instance_not_found"}')
						return
					end
				end
				if cur:IsA("BasePart") then target = cur.Position
				elseif cur:IsA("Model") and cur.PrimaryPart then target = cur.PrimaryPart.Position
				else target = cur:GetPivot().Position end
			else
				target = Vector3.new(d.x or 0, d.y or 0, d.z or 0)
			end
			local path = PathfindingService:CreatePath({AgentRadius=2,AgentHeight=5,AgentCanJump=true})
			local pok = pcall(function() path:ComputeAsync(root.Position, target) end)
			local method = "direct"
			if pok and path.Status == Enum.PathStatus.Success then
				method = "pathfinding"
				for _, wp in ipairs(path:GetWaypoints()) do
					hum:MoveTo(wp.Position)
					if wp.Action == Enum.PathWaypointAction.Jump then hum.Jump = true end
					hum.MoveToFinished:Wait()
				end
			else
				hum:MoveTo(target)
				hum.MoveToFinished:Wait()
			end
			local fp = root.Position
			print(NAV_RES .. ':{"success":true,"method":"' .. method .. '","position":[' .. fp.X .. ',' .. fp.Y .. ',' .. fp.Z .. ']}')
		end)
	end
end)

task.spawn(function()
	postReady()
	while true do
		local ok, result = requestAsync("GET", "/poll?instanceId=" .. INSTANCE_ID, nil)
		if ok and result and result.Success and result.Body and result.Body ~= "" then
			local decodedOk, decoded = pcall(function()
				return HttpService:JSONDecode(result.Body)
			end)
			if decodedOk and decoded and decoded.request and decoded.requestId then
				handleRequest(decoded.requestId, decoded.request)
			end
		end
		task.wait(0.2)
	end
end)`;
}

function injectStopListener() {
	const listener = new Instance("Script");
	listener.Name = "__MCP_CommandListener";
	listener.Parent = ServerScriptService;

	const source = buildCommandListenerSource(getActiveServerUrl());
	const [seOk] = pcall(() => {
		ScriptEditorService.UpdateSourceAsync(listener, () => source);
	});
	if (!seOk) {
		(listener as unknown as { Source: string }).Source = source;
	}

	stopListenerScript = listener;
}

function cleanupStopListener() {
	if (stopListenerScript) {
		pcall(() => stopListenerScript!.Destroy());
		stopListenerScript = undefined;
	}
}

function startPlaytest(requestData: Record<string, unknown>) {
	const mode = requestData.mode as string | undefined;
	const numPlayers = requestData.numPlayers as number | undefined;
	const waitForTargets = requestData.waitForTargets as boolean | undefined;
	const timeout = requestData.timeout as number | undefined;

	if (mode !== "play" && mode !== "run") {
		return { error: 'mode must be "play" or "run"' };
	}

	if (testRunning) {
		return { error: "A test is already running" };
	}

	testRunning = true;
	outputBuffer = [];
	testResult = undefined;
	testError = undefined;

	cleanupStopListener();

	logConnection = LogService.MessageOut.Connect((message, messageType) => {
		if (message === STOP_SIGNAL) return;
		if (message.sub(1, NAV_SIGNAL.size()) === NAV_SIGNAL) return;
		if (message.sub(1, NAV_RESULT.size() + 1) === `${NAV_RESULT}:`) {
			if (navResultCallback) {
				navResultCallback(message.sub(NAV_RESULT.size() + 2));
			}
			return;
		}
		outputBuffer.push({
			message,
			messageType: messageType.Name,
			timestamp: tick(),
		});
	});

	const [injected, injErr] = pcall(() => injectStopListener());
	if (!injected) {
		warn(`[MCP] Failed to inject stop listener: ${injErr}`);
	}

	if (numPlayers !== undefined && mode === "run") {
		const TestService = game.GetService("TestService") as TestService & { NumberOfPlayers: number };
		TestService.NumberOfPlayers = math.clamp(numPlayers, 1, 8);
	}

	task.spawn(() => {
		const [ok, result] = pcall(() => {
			if (mode === "play") {
				return StudioTestService.ExecutePlayModeAsync({});
			}
			return StudioTestService.ExecuteRunModeAsync({});
		});

		if (ok) {
			testResult = result;
		} else {
			testError = tostring(result);
		}

		if (logConnection) {
			logConnection.Disconnect();
			logConnection = undefined;
		}
		testRunning = false;

		cleanupStopListener();
	});

	const msg = numPlayers !== undefined
		? `Playtest started in ${mode} mode with ${numPlayers} player(s)`
		: `Playtest started in ${mode} mode`;
	return { success: true, message: msg, waitForTargets, timeout };
}

function waitForPlaytestTargets(requestData: Record<string, unknown>) {
	const targets = requestData.targets as string[] | undefined;
	const timeout = (requestData.timeout as number) ?? 20;
	return {
		success: true,
		targets: targets ?? [],
		timeout,
		message: "Target readiness is tracked by the MCP server instance registry.",
	};
}

function getPlaytestTargets(_requestData: Record<string, unknown>) {
	return {
		success: true,
		role: game.GetService("RunService").IsServer() ? "server" : "client",
		isRunning: testRunning,
		outputCount: outputBuffer.size(),
	};
}

function stopPlaytest(_requestData: Record<string, unknown>) {
	if (testRunning) {
		warn(STOP_SIGNAL);
		return {
			success: true,
			output: [...outputBuffer],
			outputCount: outputBuffer.size(),
			message: "Playtest stop signal sent.",
		};
	}

	const endTest = StudioTestService as unknown as Instance & { EndTest(reason: string): void };
	const [endOk] = pcall(() => {
		endTest.EndTest("stopped_by_mcp");
	});
	if (endOk) {
		return {
			success: true,
			output: [],
			outputCount: 0,
			message: "Playtest stopped via StudioTestService.",
		};
	}

	return { error: "No MCP-started test is running and direct stop failed. The playtest may have been started manually." };
}

function getPlaytestOutput(_requestData: Record<string, unknown>) {
	return {
		isRunning: testRunning,
		output: [...outputBuffer],
		outputCount: outputBuffer.size(),
		testResult: testResult !== undefined ? tostring(testResult) : undefined,
		testError,
	};
}

function characterNavigation(requestData: Record<string, unknown>) {
	if (!testRunning) {
		return { error: "Playtest must be running. Start a playtest in 'play' mode first." };
	}

	const position = requestData.position as number[] | undefined;
	const instancePath = requestData.instancePath as string | undefined;
	const waitForCompletion = (requestData.waitForCompletion as boolean) ?? true;
	const timeout = (requestData.timeout as number) ?? 25;

	if (!position && !instancePath) {
		return { error: "Either position [x, y, z] or instancePath is required" };
	}

	let navData: string;
	if (position) {
		navData = HttpService.JSONEncode({ x: position[0], y: position[1], z: position[2] });
	} else {
		navData = HttpService.JSONEncode({ instancePath });
	}

	warn(`${NAV_SIGNAL}:${navData}`);

	if (!waitForCompletion) {
		return { success: true, message: "Navigation command sent" };
	}

	let result: string | undefined;
	navResultCallback = (json: string) => {
		result = json;
	};

	const startTime = tick();
	while (!result && tick() - startTime < timeout) {
		task.wait(0.2);
	}
	navResultCallback = undefined;

	if (result) {
		const [ok, parsed] = pcall(() => HttpService.JSONDecode(result!));
		if (ok) return parsed;
		return { success: true, rawResult: result };
	}
	return { error: `Navigation timed out after ${timeout} seconds` };
}

export = {
	startPlaytest,
	waitForPlaytestTargets,
	getPlaytestTargets,
	stopPlaytest,
	getPlaytestOutput,
	characterNavigation,
};
