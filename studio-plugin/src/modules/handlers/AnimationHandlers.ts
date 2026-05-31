import { HttpService } from "@rbxts/services";
import Utils from "../Utils";
import Recording from "../Recording";
import CaptureHandlers from "./CaptureHandlers";

const { getInstancePath, getInstanceByPath } = Utils;
const { beginRecording, finishRecording } = Recording;

type ResolveResult = {
	target?: Instance;
	owner?: Humanoid | AnimationController;
	animator?: Animator;
	createdAnimator: boolean;
	issues: string[];
	warnings: string[];
	motor6DCount: number;
	motorRoot?: Instance;
};

type PreviewRecord = {
	track: AnimationTrack;
	animator: Animator;
	mode: string;
	stopped: boolean;
	fadeTime: number;
	motorTransforms: Map<Motor6D, CFrame>;
	motorRootPath?: string;
};

type CameraSnapshot = {
	camera: Camera;
	cframe: CFrame;
	focus: CFrame;
	cameraType: Enum.CameraType;
	fieldOfView: number;
};

type SampleResult = {
	success?: boolean;
	error?: string;
	status?: string;
	animationPath?: string;
	rigPath?: string;
	animatorPath?: string;
	ownerPath?: string;
	trackLength?: number;
	frameCount?: number;
	timestamps?: number[];
	createdAnimator?: boolean;
	motor6DCount?: number;
	maxChangedMotorCount?: number;
	maxChangedPartCount?: number;
	frames?: Record<string, unknown>[];
	warnings?: string[];
	issues?: string[];
};

const activePreviews = new Map<string, PreviewRecord>();
const activeEditPreviewByRoot = new Map<string, string>();

function normalizeAnimationId(animationId: unknown): string | undefined {
	if (animationId === undefined) return undefined;

	const raw = tostring(animationId).gsub("^%s+", "")[0].gsub("%s+$", "")[0];
	if (raw === "") return undefined;

	const [digitsOnly] = raw.match("^(%d+)$") as LuaTuple<[string?]>;
	if (digitsOnly !== undefined) {
		return `rbxassetid://${digitsOnly}`;
	}

	return raw;
}

function readPositiveNumber(value: unknown, fallback: number, max?: number): number {
	if (typeIs(value, "number") && value > 0) {
		return max !== undefined ? math.min(value, max) : value;
	}
	return fallback;
}

function readNonNegativeNumber(value: unknown, fallback: number, max?: number): number {
	if (typeIs(value, "number") && value >= 0) {
		return max !== undefined ? math.min(value, max) : value;
	}
	return fallback;
}

function readPositiveInteger(value: unknown, fallback: number, max: number): number {
	if (typeIs(value, "number") && value > 0) {
		return math.floor(math.min(value, max));
	}
	return fallback;
}

function getAnimation(animationPath: string): LuaTuple<[Animation | undefined, string | undefined]> {
	if (!animationPath) {
		return [undefined, "Animation path is required"] as unknown as LuaTuple<[Animation | undefined, string | undefined]>;
	}

	const instance = getInstanceByPath(animationPath);
	if (!instance) {
		return [undefined, `Animation not found: ${animationPath}`] as unknown as LuaTuple<[Animation | undefined, string | undefined]>;
	}

	if (!instance.IsA("Animation")) {
		return [undefined, `Instance is not an Animation: ${animationPath}`] as unknown as LuaTuple<[Animation | undefined, string | undefined]>;
	}

	return [instance, undefined] as unknown as LuaTuple<[Animation | undefined, string | undefined]>;
}

function findFirstDescendantWhichIsA(root: Instance, className: keyof Instances): Instance | undefined {
	for (const descendant of root.GetDescendants()) {
		if (descendant.IsA(className)) {
			return descendant;
		}
	}
	return undefined;
}

function countMotor6D(root: Instance): number {
	let count = 0;
	if (root.IsA("Motor6D")) count++;
	for (const descendant of root.GetDescendants()) {
		if (descendant.IsA("Motor6D")) count++;
	}
	return count;
}

function collectMotor6DTransforms(root: Instance): Map<Motor6D, CFrame> {
	const transforms = new Map<Motor6D, CFrame>();
	if (root.IsA("Motor6D")) {
		transforms.set(root, root.Transform);
	}
	for (const descendant of root.GetDescendants()) {
		if (descendant.IsA("Motor6D")) {
			transforms.set(descendant, descendant.Transform);
		}
	}
	return transforms;
}

function isUnderWorkspace(instance: Instance): boolean {
	return instance === game.Workspace || instance.IsDescendantOf(game.Workspace);
}

function getMotorRoot(target: Instance, owner?: Humanoid | AnimationController): Instance {
	if (owner && owner.Parent) return owner.Parent;
	if (target.IsA("Animator") && target.Parent) {
		const animatorParent = target.Parent;
		if (
			(animatorParent.IsA("Humanoid") || animatorParent.IsA("AnimationController")) &&
			animatorParent.Parent
		) {
			return animatorParent.Parent;
		}
		return animatorParent;
	}
	return target;
}

function cleanupPreview(previewId: string, record: PreviewRecord, fadeTime?: number) {
	record.stopped = true;

	pcall(() => {
		record.track.Stop(fadeTime ?? record.fadeTime);
	});

	if (record.mode === "edit") {
		record.motorTransforms.forEach((transform, motor) => {
			pcall(() => {
				motor.Transform = transform;
			});
		});

		pcall(() => {
			record.animator.StepAnimations(0);
		});

		if (record.motorRootPath && activeEditPreviewByRoot.get(record.motorRootPath) === previewId) {
			activeEditPreviewByRoot.delete(record.motorRootPath);
		}
	}

	activePreviews.delete(previewId);
}

function stopExistingEditPreviewForRoot(rootPath: string, fadeTime: number) {
	const existingPreviewId = activeEditPreviewByRoot.get(rootPath);
	if (!existingPreviewId) return;

	const existingRecord = activePreviews.get(existingPreviewId);
	if (existingRecord) {
		cleanupPreview(existingPreviewId, existingRecord, fadeTime);
	} else {
		activeEditPreviewByRoot.delete(rootPath);
	}
}

function resolveAnimator(rigPath: string, createAnimator: boolean): ResolveResult {
	const issues: string[] = [];
	const warnings: string[] = [];
	const target = getInstanceByPath(rigPath);

	if (!target) {
		return {
			createdAnimator: false,
			issues: [`Rig target not found: ${rigPath}`],
			warnings,
			motor6DCount: 0,
		};
	}

	let owner: Humanoid | AnimationController | undefined;
	let animator: Animator | undefined;

	if (target.IsA("Animator")) {
		animator = target;
		const parent = target.Parent;
		if (parent && (parent.IsA("Humanoid") || parent.IsA("AnimationController"))) {
			owner = parent;
		}
	} else if (target.IsA("Humanoid") || target.IsA("AnimationController")) {
		owner = target;
		animator = target.FindFirstChildOfClass("Animator");
	} else {
		const humanoid = target.IsA("Model")
			? findFirstDescendantWhichIsA(target, "Humanoid") as Humanoid | undefined
			: undefined;
		const controller = target.IsA("Model")
			? findFirstDescendantWhichIsA(target, "AnimationController") as AnimationController | undefined
			: undefined;
		const existingAnimator = findFirstDescendantWhichIsA(target, "Animator") as Animator | undefined;

		if (humanoid) {
			owner = humanoid;
			animator = humanoid.FindFirstChildOfClass("Animator");
		} else if (controller) {
			owner = controller;
			animator = controller.FindFirstChildOfClass("Animator");
		} else if (existingAnimator) {
			animator = existingAnimator;
			const parent = existingAnimator.Parent;
			if (parent && (parent.IsA("Humanoid") || parent.IsA("AnimationController"))) {
				owner = parent;
			}
		}
	}

	if (!owner && !animator) {
		issues.push("No Humanoid, AnimationController, or Animator found under rig");
	}

	let createdAnimator = false;
	if (!animator && owner) {
		if (createAnimator) {
			animator = new Instance("Animator");
			animator.Parent = owner;
			createdAnimator = true;
		} else {
			warnings.push("Animator missing; call bind_animation with createAnimator true to create one");
		}
	}

	const motorRoot = getMotorRoot(target, owner);
	const motor6DCount = countMotor6D(motorRoot);
	if (motor6DCount === 0) {
		warnings.push("No Motor6D joints found; animation may not visibly affect this rig");
	}

	return {
		target,
		owner,
		animator,
		createdAnimator,
		issues,
		warnings,
		motor6DCount,
		motorRoot,
	};
}

function getAnimationPriority(priority: string): Enum.AnimationPriority | undefined {
	return (Enum.AnimationPriority as unknown as Record<string, Enum.AnimationPriority>)[priority];
}

function waitForTrackLength(track: AnimationTrack, timeoutSeconds: number): number {
	const startedAt = tick();
	while (track.Length <= 0 && tick() - startedAt < timeoutSeconds) {
		task.wait(0.05);
	}
	return track.Length;
}

function buildSampleTimestamps(requestData: Record<string, unknown>, trackLength: number): number[] {
	const rawTimestamps = requestData.timestamps;
	const timestamps: number[] = [];

	if (typeIs(rawTimestamps, "table")) {
		const values = rawTimestamps as unknown[];
		for (let i = 0; i < values.size() && timestamps.size() < 8; i++) {
			const value = values[i];
			if (typeIs(value, "number") && value >= 0) {
				timestamps.push(math.min(value, 10));
			}
		}
		if (timestamps.size() > 0) {
			return timestamps;
		}
	}

	const frameCount = readPositiveInteger(requestData.frameCount, 5, 8);
	const speed = readPositiveNumber(requestData.speed, 1, 10);
	const fallbackDuration = trackLength > 0 ? math.min(trackLength, 2) : 2;
	const duration = readPositiveNumber(requestData.duration, fallbackDuration, 10);
	const looped = requestData.looped === true;
	const timelineDuration = !looped && trackLength > 0
		? math.min(duration * speed, trackLength)
		: duration * speed;

	if (frameCount === 1) {
		return [0];
	}

	for (let i = 0; i < frameCount; i++) {
		timestamps.push((timelineDuration * i) / (frameCount - 1));
	}
	return timestamps;
}

function getSampleTime(timestamp: number, trackLength: number, looped: boolean): number {
	if (trackLength <= 0) {
		return timestamp;
	}
	if (looped) {
		return timestamp % trackLength;
	}
	return math.min(timestamp, trackLength);
}

function getMotorRootBounds(root: Instance): LuaTuple<[CFrame | undefined, Vector3 | undefined]> {
	if (root.IsA("Model")) {
		const [boxCFrame, boxSize] = root.GetBoundingBox();
		return [boxCFrame, boxSize] as unknown as LuaTuple<[CFrame | undefined, Vector3 | undefined]>;
	}
	if (root.IsA("BasePart")) {
		return [root.CFrame, root.Size] as unknown as LuaTuple<[CFrame | undefined, Vector3 | undefined]>;
	}

	const part = findFirstDescendantWhichIsA(root, "BasePart") as BasePart | undefined;
	if (part) {
		return [part.CFrame, part.Size] as unknown as LuaTuple<[CFrame | undefined, Vector3 | undefined]>;
	}

	return [undefined, undefined] as unknown as LuaTuple<[CFrame | undefined, Vector3 | undefined]>;
}

function frameCameraForCapture(root: Instance, requestData: Record<string, unknown>, warnings: string[]): CameraSnapshot | undefined {
	if (requestData.cameraMode === "current") {
		return undefined;
	}

	const camera = game.Workspace.CurrentCamera;
	if (!camera) {
		warnings.push("Workspace.CurrentCamera is not available; captured current viewport camera");
		return undefined;
	}

	const [boxCFrame, boxSize] = getMotorRootBounds(root);
	if (!boxCFrame || !boxSize) {
		warnings.push("Could not compute rig bounds; captured current viewport camera");
		return undefined;
	}

	const snapshot: CameraSnapshot = {
		camera,
		cframe: camera.CFrame,
		focus: camera.Focus,
		cameraType: camera.CameraType,
		fieldOfView: camera.FieldOfView,
	};

	const center = boxCFrame.Position;
	const maxAxis = math.max(1, math.max(boxSize.X, math.max(boxSize.Y, boxSize.Z)));
	const distance = math.max(8, maxAxis * 2.75);
	const heightOffset = math.max(2, maxAxis * 0.35);
	const cameraPosition = new Vector3(center.X + distance, center.Y + heightOffset, center.Z + distance);

	const [success, errorMessage] = pcall(() => {
		camera.CameraType = Enum.CameraType.Scriptable;
		camera.CFrame = CFrame.lookAt(cameraPosition, center);
		camera.Focus = new CFrame(center);
	});

	if (!success) {
		warnings.push(`Could not frame rig camera: ${tostring(errorMessage)}`);
		return undefined;
	}

	task.wait(0.1);
	return snapshot;
}

function restoreCamera(snapshot?: CameraSnapshot) {
	if (!snapshot) return;
	pcall(() => {
		snapshot.camera.CameraType = snapshot.cameraType;
		snapshot.camera.CFrame = snapshot.cframe;
		snapshot.camera.Focus = snapshot.focus;
		snapshot.camera.FieldOfView = snapshot.fieldOfView;
	});
}

function restoreMotorTransforms(transforms: Map<Motor6D, CFrame>, animator?: Animator) {
	transforms.forEach((transform, motor) => {
		pcall(() => {
			motor.Transform = transform;
		});
	});
	if (animator) {
		pcall(() => {
			animator.StepAnimations(0);
		});
	}
}

function collectBasePartCFrames(root: Instance): Map<BasePart, CFrame> {
	const cframes = new Map<BasePart, CFrame>();
	if (root.IsA("BasePart")) {
		cframes.set(root, root.CFrame);
	}
	for (const descendant of root.GetDescendants()) {
		if (descendant.IsA("BasePart")) {
			cframes.set(descendant, descendant.CFrame);
		}
	}
	return cframes;
}

function restoreBasePartCFrames(cframes: Map<BasePart, CFrame>) {
	cframes.forEach((cframe, part) => {
		pcall(() => {
			part.CFrame = cframe;
		});
	});
}

function countChangedMotorTransforms(transforms: Map<Motor6D, CFrame>): number {
	let changed = 0;
	transforms.forEach((transform, motor) => {
		if (motor.Transform !== transform) {
			changed++;
		}
	});
	return changed;
}

function countChangedBasePartCFrames(cframes: Map<BasePart, CFrame>): number {
	let changed = 0;
	cframes.forEach((cframe, part) => {
		if (part.CFrame !== cframe) {
			changed++;
		}
	});
	return changed;
}

function setTrackPriority(track: AnimationTrack, priority: unknown, warnings: string[]) {
	if (priority === undefined) return;
	if (!typeIs(priority, "string") || priority === "") {
		warnings.push("priority must be an AnimationPriority name");
		return;
	}

	const priorityEnum = getAnimationPriority(priority);
	if (priorityEnum !== undefined) {
		pcall(() => {
			track.Priority = priorityEnum;
		});
	} else {
		warnings.push(`Unknown AnimationPriority: ${priority}`);
	}
}

function sampleAnimationFrames(requestData: Record<string, unknown>): SampleResult {
	const animationPath = requestData.animationPath as string;
	const rigPath = requestData.rigPath as string;
	const looped = requestData.looped === true;
	const weight = readPositiveNumber(requestData.weight, 1);
	const maxWidth = readPositiveInteger(requestData.maxWidth, 640, 1024);
	const maxHeight = readPositiveInteger(requestData.maxHeight, 480, 1024);

	const [animation, animationError] = getAnimation(animationPath);
	if (!animation) {
		return { success: false, error: animationError, issues: animationError ? [animationError] : undefined };
	}
	if (animation.AnimationId === "") {
		return { success: false, error: "AnimationId is required before capturing animation frames", issues: ["AnimationId is required before capturing animation frames"] };
	}
	if (!rigPath) {
		return { success: false, error: "rigPath is required", issues: ["rigPath is required"] };
	}

	const resolved = resolveAnimator(rigPath, false);
	if (resolved.issues.size() > 0) {
		return {
			success: false,
			error: resolved.issues[0],
			issues: resolved.issues,
			warnings: resolved.warnings,
		};
	}

	const targetWorkspaceReady = resolved.target !== undefined && isUnderWorkspace(resolved.target);
	const ownerWorkspaceReady = resolved.owner !== undefined && isUnderWorkspace(resolved.owner);
	const animatorWorkspaceReady = resolved.animator !== undefined && isUnderWorkspace(resolved.animator);

	if (resolved.animator && !animatorWorkspaceReady) {
		return { success: false, error: "Animator must be under Workspace before LoadAnimation can run" };
	}
	if (!resolved.animator && (!resolved.owner || (!targetWorkspaceReady && !ownerWorkspaceReady))) {
		return { success: false, error: "Animator must be under Workspace before LoadAnimation can run" };
	}

	let createdPreviewAnimator: Animator | undefined;
	if (!resolved.animator && resolved.owner) {
		const [createSuccess, createdAnimator] = pcall(() => {
			const animator = new Instance("Animator");
			animator.Parent = resolved.owner;
			return animator;
		});

		if (!createSuccess || !createdAnimator) {
			return { success: false, error: `Failed to create Animator: ${createdAnimator}` };
		}

		resolved.animator = createdAnimator;
		createdPreviewAnimator = createdAnimator;
		resolved.createdAnimator = true;
	}

	if (!resolved.animator) {
		return { success: false, error: "Animator not found" };
	}

	const animator = resolved.animator;
	const motorRoot = resolved.motorRoot ?? resolved.target ?? animator;
	const motorRootPath = getInstancePath(motorRoot);
	stopExistingEditPreviewForRoot(motorRootPath, 0);

	const originalTransforms = collectMotor6DTransforms(motorRoot);
	const originalPartCFrames = collectBasePartCFrames(motorRoot);
	const [loadSuccess, trackOrError] = pcall(() => animator.LoadAnimation(animation));
	if (!loadSuccess || !trackOrError) {
		if (createdPreviewAnimator) {
			pcall(() => createdPreviewAnimator.Destroy());
		}
		return { success: false, error: `Failed to load animation: ${trackOrError}` };
	}

	const track = trackOrError;
	const warnings = resolved.warnings;
	track.Looped = looped;
	setTrackPriority(track, requestData.priority, warnings);

	const [playSuccess, playError] = pcall(() => {
		track.Play(0, weight, 0);
		track.AdjustSpeed(0);
	});
	if (!playSuccess) {
		pcall(() => track.Destroy());
		if (createdPreviewAnimator) {
			pcall(() => createdPreviewAnimator.Destroy());
		}
		restoreMotorTransforms(originalTransforms, animator);
		restoreBasePartCFrames(originalPartCFrames);
		return { success: false, error: `Failed to play animation for frame capture: ${playError}` };
	}

	const trackLength = waitForTrackLength(track, 2);
	if (trackLength <= 0) {
		warnings.push("AnimationTrack length was not available before sampling; using requested timestamps as-is");
	}

	const timestamps = buildSampleTimestamps(requestData, trackLength);
	const frames: Record<string, unknown>[] = [];
	let maxChangedMotorCount = 0;
	let maxChangedPartCount = 0;
	const cameraSnapshot = frameCameraForCapture(motorRoot, requestData, warnings);

	for (let i = 0; i < timestamps.size(); i++) {
		const timestamp = readNonNegativeNumber(timestamps[i], 0, 10);
		const sampleTime = getSampleTime(timestamp, trackLength, looped);
		const [sampleSuccess, sampleError] = pcall(() => {
			track.TimePosition = sampleTime;
			animator.StepAnimations(0);
		});

		if (!sampleSuccess) {
			warnings.push(`Failed to sample frame ${i}: ${tostring(sampleError)}`);
			continue;
		}

		task.wait(0.05);
		const changedMotorCount = countChangedMotorTransforms(originalTransforms);
		const changedPartCount = countChangedBasePartCFrames(originalPartCFrames);
		maxChangedMotorCount = math.max(maxChangedMotorCount, changedMotorCount);
		maxChangedPartCount = math.max(maxChangedPartCount, changedPartCount);
		const screenshot = CaptureHandlers.captureScreenshotData({
			maxWidth,
			maxHeight,
		}) as Record<string, unknown>;

		if (screenshot.error !== undefined) {
			restoreCamera(cameraSnapshot);
			pcall(() => track.Stop(0));
			pcall(() => track.Destroy());
			restoreMotorTransforms(originalTransforms, animator);
			restoreBasePartCFrames(originalPartCFrames);
			if (createdPreviewAnimator) {
				pcall(() => createdPreviewAnimator.Destroy());
			}
			return {
				success: false,
				error: tostring(screenshot.error),
				animationPath: getInstancePath(animation),
				rigPath,
				frames,
				warnings,
			};
		}

		screenshot.index = i;
		screenshot.timestamp = timestamp;
		screenshot.sampleTime = sampleTime;
		screenshot.changedMotorCount = changedMotorCount;
		screenshot.changedPartCount = changedPartCount;
		frames.push(screenshot);
	}

	restoreCamera(cameraSnapshot);
	pcall(() => track.Stop(0));
	pcall(() => track.Destroy());
	restoreMotorTransforms(originalTransforms, animator);
	restoreBasePartCFrames(originalPartCFrames);
	if (createdPreviewAnimator) {
		pcall(() => createdPreviewAnimator.Destroy());
	}

	return {
		success: true,
		animationPath: getInstancePath(animation),
		rigPath,
		animatorPath: getInstancePath(animator),
		ownerPath: resolved.owner ? getInstancePath(resolved.owner) : undefined,
		trackLength,
		frameCount: frames.size(),
		timestamps,
		createdAnimator: resolved.createdAnimator,
		motor6DCount: resolved.motor6DCount,
		maxChangedMotorCount,
		maxChangedPartCount,
		frames,
		warnings,
	};
}

function captureAnimationFrames(requestData: Record<string, unknown>) {
	return sampleAnimationFrames(requestData);
}

function evaluateAnimation(requestData: Record<string, unknown>) {
	const sample = sampleAnimationFrames(requestData);
	const checks: Record<string, unknown>[] = [];

	checks.push({
		name: "animation_loaded",
		status: sample.success ? "pass" : "fail",
		details: sample.error ?? "Animation loaded for sampling",
	});

	checks.push({
		name: "rig_resolved",
		status: sample.animatorPath !== undefined ? "pass" : "fail",
		details: {
			rigPath: requestData.rigPath,
			animatorPath: sample.animatorPath,
			motor6DCount: sample.motor6DCount ?? 0,
		},
	});

	checks.push({
		name: "frames_captured",
		status: sample.frameCount !== undefined && sample.frameCount > 0 ? "pass" : "fail",
		details: {
			frameCount: sample.frameCount ?? 0,
		},
	});

	checks.push({
		name: "motion_detected",
		status: (
			(sample.maxChangedMotorCount !== undefined && sample.maxChangedMotorCount > 0) ||
			(sample.maxChangedPartCount !== undefined && sample.maxChangedPartCount > 0)
		) ? "pass" : "warn",
		details: {
			maxChangedMotorCount: sample.maxChangedMotorCount ?? 0,
			maxChangedPartCount: sample.maxChangedPartCount ?? 0,
		},
	});

	const expectedDescription = requestData.expectedDescription as string | undefined;
	let semanticStatus = "not_requested";
	if (expectedDescription !== undefined && expectedDescription !== "") {
		semanticStatus = "needs_ai_review";
		checks.push({
			name: "visual_expectation",
			status: "warn",
			details: "Inspect the returned PNG frames against expectedDescription.",
			expectedDescription,
		});
	}

	let technicalStatus = "pass";
	for (const check of checks) {
		if (check.name === "visual_expectation") {
			continue;
		}
		if (check.status === "fail") {
			technicalStatus = "fail";
			break;
		}
		if (check.status === "warn" && technicalStatus !== "fail") {
			technicalStatus = "warn";
		}
	}

	return {
		success: sample.success === true && technicalStatus !== "fail",
		status: technicalStatus === "fail" ? "fail" : (semanticStatus === "needs_ai_review" || technicalStatus === "warn" ? "warn" : "pass"),
		technicalStatus,
		semanticStatus,
		expectedDescription,
		sequencePath: requestData.sequencePath,
		checks,
		animationPath: sample.animationPath,
		rigPath: sample.rigPath ?? requestData.rigPath,
		animatorPath: sample.animatorPath,
		ownerPath: sample.ownerPath,
		trackLength: sample.trackLength,
		frameCount: sample.frameCount,
		timestamps: sample.timestamps,
		createdAnimator: sample.createdAnimator,
		motor6DCount: sample.motor6DCount,
		maxChangedMotorCount: sample.maxChangedMotorCount,
		maxChangedPartCount: sample.maxChangedPartCount,
		frames: sample.frames,
		warnings: sample.warnings,
		issues: sample.issues,
		error: sample.error,
	};
}

function createAnimation(requestData: Record<string, unknown>) {
	const parentPath = requestData.parentPath as string;
	const name = (requestData.name as string) ?? "Animation";
	const normalizedAnimationId = normalizeAnimationId(requestData.animationId);

	if (!parentPath) {
		return { error: "parentPath is required" };
	}

	const parent = getInstanceByPath(parentPath);
	if (!parent) {
		return { error: `Parent instance not found: ${parentPath}` };
	}

	const recordingId = beginRecording(`Create Animation ${name}`);
	const [success, result] = pcall(() => {
		const animation = new Instance("Animation");
		animation.Name = name;
		if (normalizedAnimationId !== undefined) {
			animation.AnimationId = normalizedAnimationId;
		}
		animation.Parent = parent;

		return {
			success: true,
			animationPath: getInstancePath(animation),
			name: animation.Name,
			animationId: animation.AnimationId,
			message: "Animation created successfully",
		};
	});

	finishRecording(recordingId, success);
	if (success) return result;
	return { error: `Failed to create animation: ${result}` };
}

function listAnimations(requestData: Record<string, unknown>) {
	const rootPath = (requestData.rootPath as string) ?? "game";
	const maxResults = readPositiveNumber(requestData.maxResults, 100);
	const root = getInstanceByPath(rootPath);

	if (!root) {
		return { error: `Root instance not found: ${rootPath}` };
	}

	const animations: Record<string, unknown>[] = [];
	const animators: Record<string, unknown>[] = [];
	const humanoids: Record<string, unknown>[] = [];
	const animationControllers: Record<string, unknown>[] = [];
	let total = 0;
	let truncated = false;

	function pushResult(list: Record<string, unknown>[], value: Record<string, unknown>) {
		if (total >= maxResults) {
			truncated = true;
			return;
		}
		list.push(value);
		total++;
	}

	function scan(instance: Instance) {
		if (truncated) return;

		if (instance.IsA("Animation")) {
			pushResult(animations, {
				name: instance.Name,
				path: getInstancePath(instance),
				animationId: tostring(instance.AnimationId),
			});
		} else if (instance.IsA("Animator")) {
			pushResult(animators, {
				name: instance.Name,
				path: getInstancePath(instance),
				parent: instance.Parent ? getInstancePath(instance.Parent) : undefined,
			});
		} else if (instance.IsA("Humanoid")) {
			pushResult(humanoids, {
				name: instance.Name,
				path: getInstancePath(instance),
				hasAnimator: instance.FindFirstChildOfClass("Animator") !== undefined,
			});
		} else if (instance.IsA("AnimationController")) {
			pushResult(animationControllers, {
				name: instance.Name,
				path: getInstancePath(instance),
				hasAnimator: instance.FindFirstChildOfClass("Animator") !== undefined,
			});
		}

		for (const child of instance.GetChildren()) {
			if (truncated) return;
			scan(child);
		}
	}

	scan(root);

	return {
		success: true,
		rootPath,
		animations,
		animators,
		humanoids,
		animationControllers,
		count: total,
		truncated,
		nextHint: truncated ? "Call list_animations with a narrower rootPath or higher maxResults." : undefined,
	};
}

function bindAnimation(requestData: Record<string, unknown>) {
	const animationPath = requestData.animationPath as string;
	const rigPath = requestData.rigPath as string;
	const createAnimatorFlag = requestData.createAnimator !== false;

	const [animation, animationError] = getAnimation(animationPath);
	if (!animation) {
		return { error: animationError };
	}

	if (!rigPath) {
		return { error: "rigPath is required" };
	}

	const recordingId = beginRecording(`Bind Animation ${animation.Name}`);
	const [success, result] = pcall(() => {
		const resolved = resolveAnimator(rigPath, createAnimatorFlag);
		if (resolved.issues.size() > 0) {
			return {
				success: false,
				error: resolved.issues[0],
				issues: resolved.issues,
				warnings: resolved.warnings,
			};
		}

		if (!resolved.animator) {
			return {
				success: false,
				error: "Animator missing and createAnimator is false",
				issues: ["Animator missing and createAnimator is false"],
				warnings: resolved.warnings,
			};
		}

		if (animation.AnimationId === "") {
			resolved.warnings.push("AnimationId is empty; preview_animation requires a valid AnimationId");
		}

		return {
			success: true,
			animationPath: getInstancePath(animation),
			rigPath,
			animatorPath: getInstancePath(resolved.animator),
			ownerPath: resolved.owner ? getInstancePath(resolved.owner) : undefined,
			createdAnimator: resolved.createdAnimator,
			motor6DCount: resolved.motor6DCount,
			warnings: resolved.warnings,
		};
	});

	finishRecording(recordingId, success && (result as Record<string, unknown>).success === true);
	if (success) return result;
	return { error: `Failed to bind animation: ${result}` };
}

function validateAnimationRig(requestData: Record<string, unknown>) {
	const rigPath = requestData.rigPath as string;
	const animationPath = requestData.animationPath as string | undefined;

	if (!rigPath) {
		return { error: "rigPath is required" };
	}

	const issues: string[] = [];
	const warnings: string[] = [];
	const resolved = resolveAnimator(rigPath, false);

	for (const issue of resolved.issues) issues.push(issue);
	for (const warning of resolved.warnings) warnings.push(warning);

	const workspaceReady = resolved.animator
		? isUnderWorkspace(resolved.animator)
		: resolved.target !== undefined && isUnderWorkspace(resolved.target);

	if (resolved.target && !isUnderWorkspace(resolved.target)) {
		issues.push("Animator must be under Workspace before LoadAnimation can run");
	}

	if (!resolved.animator && resolved.owner) {
		let hasMissingAnimatorWarning = false;
		for (const warning of warnings) {
			if (warning.find("Animator missing")[0] !== undefined) {
				hasMissingAnimatorWarning = true;
				break;
			}
		}
		if (!hasMissingAnimatorWarning) {
			warnings.push("Animator is missing but bind_animation can create one");
		}
	}

	let animationInfo: Record<string, unknown> | undefined;
	if (animationPath !== undefined && animationPath !== "") {
		const [animation, animationError] = getAnimation(animationPath);
		if (!animation) {
			issues.push(animationError ?? `Animation not found: ${animationPath}`);
		} else {
			if (animation.AnimationId === "") {
				issues.push("AnimationId is required before previewing");
			}
			animationInfo = {
				path: getInstancePath(animation),
				name: animation.Name,
				animationId: tostring(animation.AnimationId),
			};
		}
	}

	return {
		success: issues.size() === 0,
		issues,
		warnings,
		resolved: {
			targetPath: resolved.target ? getInstancePath(resolved.target) : undefined,
			ownerPath: resolved.owner ? getInstancePath(resolved.owner) : undefined,
			animatorPath: resolved.animator ? getInstancePath(resolved.animator) : undefined,
			workspaceReady,
			motor6DCount: resolved.motor6DCount,
			animation: animationInfo,
		},
	};
}

function previewAnimation(requestData: Record<string, unknown>) {
	const animationPath = requestData.animationPath as string;
	const rigPath = requestData.rigPath as string;
	const mode = (requestData.mode as string) ?? "edit";
	const duration = readPositiveNumber(requestData.duration, 2, 10);
	const fadeTime = readPositiveNumber(requestData.fadeTime, 0.1, 5);
	const weight = readPositiveNumber(requestData.weight, 1);
	const speed = readPositiveNumber(requestData.speed, 1);
	const looped = (requestData.looped as boolean) ?? false;
	const priority = requestData.priority as string | undefined;

	if (mode !== "edit" && mode !== "playtest") {
		return { error: 'mode must be "edit" or "playtest"' };
	}

	const [animation, animationError] = getAnimation(animationPath);
	if (!animation) {
		return { error: animationError };
	}
	if (animation.AnimationId === "") {
		return { error: "AnimationId is required before previewing" };
	}
	if (!rigPath) {
		return { error: "rigPath is required" };
	}

	const resolved = resolveAnimator(rigPath, false);
	if (resolved.issues.size() > 0) {
		return { error: resolved.issues[0], issues: resolved.issues, warnings: resolved.warnings };
	}
	const targetWorkspaceReady = resolved.target !== undefined && isUnderWorkspace(resolved.target);
	const ownerWorkspaceReady = resolved.owner !== undefined && isUnderWorkspace(resolved.owner);
	const animatorWorkspaceReady = resolved.animator !== undefined && isUnderWorkspace(resolved.animator);

	if (resolved.animator && !animatorWorkspaceReady) {
		return { error: "Animator must be under Workspace before LoadAnimation can run" };
	}
	if (!resolved.animator && (!resolved.owner || (!targetWorkspaceReady && !ownerWorkspaceReady))) {
		return { error: "Animator must be under Workspace before LoadAnimation can run" };
	}

	let previewRecordingId: string | undefined;
	let createdPreviewAnimator: Animator | undefined;
	if (!resolved.animator && resolved.owner) {
		previewRecordingId = beginRecording(`Create Animator for preview ${animation.Name}`);
		const [createSuccess, createdAnimator] = pcall(() => {
			const animator = new Instance("Animator");
			animator.Parent = resolved.owner;
			return animator;
		});

		if (!createSuccess || !createdAnimator) {
			finishRecording(previewRecordingId, false);
			return { error: `Failed to create Animator: ${createdAnimator}` };
		}

		resolved.animator = createdAnimator;
		createdPreviewAnimator = createdAnimator;
		resolved.createdAnimator = true;
	}

	if (!resolved.animator) {
		return { error: "Animator not found" };
	}
	const animator = resolved.animator;
	const motorRoot = resolved.motorRoot ?? resolved.target ?? animator;
	const motorRootPath = getInstancePath(motorRoot);

	if (mode === "edit") {
		stopExistingEditPreviewForRoot(motorRootPath, fadeTime);
	}

	const [loadSuccess, trackOrError] = pcall(() => animator.LoadAnimation(animation));
	if (!loadSuccess || !trackOrError) {
		if (createdPreviewAnimator) {
			pcall(() => {
				createdPreviewAnimator.Destroy();
			});
		}
		finishRecording(previewRecordingId, false);
		return { error: `Failed to load animation: ${trackOrError}` };
	}

	const track = trackOrError;
	const warnings = resolved.warnings;
	track.Looped = looped;
	if (priority !== undefined) {
		const priorityEnum = getAnimationPriority(priority);
		if (priorityEnum !== undefined) {
			pcall(() => {
				track.Priority = priorityEnum;
			});
		} else {
			warnings.push(`Unknown AnimationPriority: ${priority}`);
		}
	}

	const previewId = HttpService.GenerateGUID(false);
	const record: PreviewRecord = {
		track,
		animator,
		mode,
		stopped: false,
		fadeTime,
		motorTransforms: collectMotor6DTransforms(motorRoot),
		motorRootPath: mode === "edit" ? motorRootPath : undefined,
	};
	activePreviews.set(previewId, record);
	if (mode === "edit") {
		activeEditPreviewByRoot.set(motorRootPath, previewId);
	}

	const [playSuccess, playError] = pcall(() => {
		track.Play(fadeTime, weight, speed);
	});
	if (!playSuccess) {
		cleanupPreview(previewId, record, 0);
		if (createdPreviewAnimator) {
			pcall(() => {
				createdPreviewAnimator.Destroy();
			});
		}
		finishRecording(previewRecordingId, false);
		return { error: `Failed to play animation: ${playError}` };
	}
	finishRecording(previewRecordingId, true);

	task.spawn(() => {
		const startedAt = tick();
		let lastStep = startedAt;

		while (!record.stopped && tick() - startedAt < duration) {
			if (record.mode === "edit") {
				const now = tick();
				const deltaTime = math.max(0, math.min(now - lastStep, 1 / 15));
				lastStep = now;
				pcall(() => {
					record.animator.StepAnimations(deltaTime);
				});
			}
			task.wait();
		}

		if (!record.stopped) {
			cleanupPreview(previewId, record);
		}
	});

	return {
		success: true,
		previewId,
		animationPath: getInstancePath(animation),
		animatorPath: getInstancePath(animator),
		mode,
		trackLength: track.Length,
		isPlaying: track.IsPlaying,
		createdAnimator: resolved.createdAnimator,
		warnings,
	};
}

function stopAnimationPreview(requestData: Record<string, unknown>) {
	const previewId = requestData.previewId as string | undefined;
	const fadeTime = readPositiveNumber(requestData.fadeTime, 0.1, 5);
	const idsToStop: string[] = [];

	if (previewId !== undefined && previewId !== "") {
		idsToStop.push(previewId);
	} else {
		activePreviews.forEach((_record, id) => {
			idsToStop.push(id);
		});
	}

	const stopped: string[] = [];
	const missing: string[] = [];

	for (const id of idsToStop) {
		const record = activePreviews.get(id);
		if (!record) {
			missing.push(id);
			continue;
		}

		cleanupPreview(id, record, fadeTime);
		stopped.push(id);
	}

	return {
		success: true,
		stoppedCount: stopped.size(),
		stopped,
		missing,
	};
}

export = {
	createAnimation,
	listAnimations,
	bindAnimation,
	validateAnimationRig,
	previewAnimation,
	captureAnimationFrames,
	evaluateAnimation,
	stopAnimationPreview,
};
