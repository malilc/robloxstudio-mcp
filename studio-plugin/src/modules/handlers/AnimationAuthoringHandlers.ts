import { HttpService } from "@rbxts/services";
import Utils from "../Utils";
import Recording from "../Recording";

const { getInstanceByPath, getInstancePath } = Utils;
const { beginRecording, finishRecording } = Recording;

type PoseData = {
	name?: string;
	cframe?: number[];
	weight?: number;
	easingStyle?: string;
	easingDirection?: string;
	children?: PoseData[];
};

type KeyframeData = {
	time?: number;
	name?: string;
	poses?: PoseData[];
};

type SequenceData = {
	name?: string;
	loop?: boolean;
	priority?: string;
	keyframes?: KeyframeData[];
};

type NormalizedPoseData = {
	name: string;
	cframe: number[];
	weight?: number;
	easingStyle?: Enum.PoseEasingStyle;
	easingDirection?: Enum.PoseEasingDirection;
	children: NormalizedPoseData[];
};

type NormalizedKeyframeData = {
	time: number;
	name?: string;
	poses: NormalizedPoseData[];
};

type NormalizedSequenceData = {
	name: string;
	loop: boolean;
	priority: Enum.AnimationPriority;
	keyframes: NormalizedKeyframeData[];
};

function asRecord(value: unknown): Record<string, unknown> | undefined {
	return typeIs(value, "table") ? value as Record<string, unknown> : undefined;
}

function arrayToCFrame(values: number[]): CFrame {
	if (!typeIs(values, "table") || values.size() !== 12) {
		error("CFrame must be an array of exactly 12 numbers");
	}

	for (const value of values) {
		if (!typeIs(value, "number")) {
			error("CFrame must contain only numbers");
		}
	}

	return new CFrame(
		values[0],
		values[1],
		values[2],
		values[3],
		values[4],
		values[5],
		values[6],
		values[7],
		values[8],
		values[9],
		values[10],
		values[11],
	);
}

function serializeCFrame(cf: CFrame): number[] {
	const [x, y, z, r00, r01, r02, r10, r11, r12, r20, r21, r22] = cf.GetComponents();
	return [x, y, z, r00, r01, r02, r10, r11, r12, r20, r21, r22];
}

function parseAnimationPriority(value: unknown): LuaTuple<[Enum.AnimationPriority | undefined, string | undefined]> {
	if (value === undefined) {
		return [Enum.AnimationPriority.Action, undefined] as unknown as LuaTuple<[Enum.AnimationPriority | undefined, string | undefined]>;
	}
	if (!typeIs(value, "string") || value === "") {
		return [undefined, "priority must be an AnimationPriority name"] as unknown as LuaTuple<[Enum.AnimationPriority | undefined, string | undefined]>;
	}

	const priority = Enum.AnimationPriority.FromName(value);
	if (priority === undefined) {
		return [undefined, `Invalid AnimationPriority: ${value}`] as unknown as LuaTuple<[Enum.AnimationPriority | undefined, string | undefined]>;
	}
	return [priority, undefined] as unknown as LuaTuple<[Enum.AnimationPriority | undefined, string | undefined]>;
}

function parsePoseEasingStyle(value: unknown): LuaTuple<[Enum.PoseEasingStyle | undefined, string | undefined]> {
	if (value === undefined) {
		return [undefined, undefined] as unknown as LuaTuple<[Enum.PoseEasingStyle | undefined, string | undefined]>;
	}
	if (!typeIs(value, "string") || value === "") {
		return [undefined, "easingStyle must be a PoseEasingStyle name"] as unknown as LuaTuple<[Enum.PoseEasingStyle | undefined, string | undefined]>;
	}

	const easingStyle = Enum.PoseEasingStyle.FromName(value);
	if (easingStyle === undefined) {
		return [undefined, `Invalid PoseEasingStyle: ${value}`] as unknown as LuaTuple<[Enum.PoseEasingStyle | undefined, string | undefined]>;
	}
	return [easingStyle, undefined] as unknown as LuaTuple<[Enum.PoseEasingStyle | undefined, string | undefined]>;
}

function parsePoseEasingDirection(value: unknown): LuaTuple<[Enum.PoseEasingDirection | undefined, string | undefined]> {
	if (value === undefined) {
		return [undefined, undefined] as unknown as LuaTuple<[Enum.PoseEasingDirection | undefined, string | undefined]>;
	}
	if (!typeIs(value, "string") || value === "") {
		return [undefined, "easingDirection must be a PoseEasingDirection name"] as unknown as LuaTuple<[Enum.PoseEasingDirection | undefined, string | undefined]>;
	}

	const easingDirection = Enum.PoseEasingDirection.FromName(value);
	if (easingDirection === undefined) {
		return [undefined, `Invalid PoseEasingDirection: ${value}`] as unknown as LuaTuple<[Enum.PoseEasingDirection | undefined, string | undefined]>;
	}
	return [easingDirection, undefined] as unknown as LuaTuple<[Enum.PoseEasingDirection | undefined, string | undefined]>;
}

function resolveKeyframeSequence(sequencePath: string): LuaTuple<[KeyframeSequence | undefined, string | undefined]> {
	if (!sequencePath) {
		return [undefined, "sequencePath is required"] as unknown as LuaTuple<[KeyframeSequence | undefined, string | undefined]>;
	}

	const sequence = getInstanceByPath(sequencePath);
	if (!sequence) {
		return [undefined, `KeyframeSequence not found: ${sequencePath}`] as unknown as LuaTuple<[KeyframeSequence | undefined, string | undefined]>;
	}
	if (!sequence.IsA("KeyframeSequence")) {
		return [undefined, `Instance is not a KeyframeSequence: ${sequencePath}`] as unknown as LuaTuple<[KeyframeSequence | undefined, string | undefined]>;
	}

	return [sequence, undefined] as unknown as LuaTuple<[KeyframeSequence | undefined, string | undefined]>;
}

function resolveKeyframe(keyframePath: string): LuaTuple<[Keyframe | undefined, string | undefined]> {
	if (!keyframePath) {
		return [undefined, "keyframePath is required"] as unknown as LuaTuple<[Keyframe | undefined, string | undefined]>;
	}

	const keyframe = getInstanceByPath(keyframePath);
	if (!keyframe) {
		return [undefined, `Keyframe not found: ${keyframePath}`] as unknown as LuaTuple<[Keyframe | undefined, string | undefined]>;
	}
	if (!keyframe.IsA("Keyframe")) {
		return [undefined, `Instance is not a Keyframe: ${keyframePath}`] as unknown as LuaTuple<[Keyframe | undefined, string | undefined]>;
	}

	return [keyframe, undefined] as unknown as LuaTuple<[Keyframe | undefined, string | undefined]>;
}

function resolvePose(posePath: string): LuaTuple<[Pose | undefined, string | undefined]> {
	if (!posePath) {
		return [undefined, "posePath is required"] as unknown as LuaTuple<[Pose | undefined, string | undefined]>;
	}

	const pose = getInstanceByPath(posePath);
	if (!pose) {
		return [undefined, `Pose not found: ${posePath}`] as unknown as LuaTuple<[Pose | undefined, string | undefined]>;
	}
	if (!pose.IsA("Pose")) {
		return [undefined, `Instance is not a Pose: ${posePath}`] as unknown as LuaTuple<[Pose | undefined, string | undefined]>;
	}

	return [pose, undefined] as unknown as LuaTuple<[Pose | undefined, string | undefined]>;
}

function normalizeCFrameArray(value: unknown, path: string): number[] {
	if (!typeIs(value, "table") || (value as defined[]).size() !== 12) {
		error(`${path} must be an array of exactly 12 numbers`);
	}

	const input = value as number[];
	const normalized: number[] = [];
	for (let i = 0; i < 12; i++) {
		const component = input[i];
		if (!typeIs(component, "number")) {
			error(`${path} must contain only numbers`);
		}
		normalized.push(component);
	}
	return normalized;
}

function normalizePoseData(value: unknown, path: string): NormalizedPoseData {
	const data = asRecord(value);
	if (!data) {
		error(`${path} must be a table`);
	}

	if (!typeIs(data.name, "string")) {
		error(`${path}.name must be a string`);
	}

	const normalized: NormalizedPoseData = {
		name: data.name,
		cframe: normalizeCFrameArray(data.cframe, `${path}.cframe`),
		children: [],
	};

	if (data.weight !== undefined) {
		if (!typeIs(data.weight, "number")) {
			error(`${path}.weight must be a number`);
		}
		normalized.weight = data.weight;
	}

	const [style, styleWarning] = parsePoseEasingStyle(data.easingStyle);
	if (styleWarning !== undefined) {
		error(`${path}.${styleWarning}`);
	}
	if (style !== undefined) {
		normalized.easingStyle = style;
	}

	const [direction, directionWarning] = parsePoseEasingDirection(data.easingDirection);
	if (directionWarning !== undefined) {
		error(`${path}.${directionWarning}`);
	}
	if (direction !== undefined) {
		normalized.easingDirection = direction;
	}

	if (data.children !== undefined) {
		if (!typeIs(data.children, "table")) {
			error(`${path}.children must be an array`);
		}
		const children = data.children as unknown[];
		for (let i = 0; i < children.size(); i++) {
			normalized.children.push(normalizePoseData(children[i], `${path}.children[${i}]`));
		}
	}

	return normalized;
}

function normalizeKeyframeData(value: unknown, index: number): NormalizedKeyframeData {
	const path = `sequenceData.keyframes[${index}]`;
	const data = asRecord(value);
	if (!data) {
		error(`${path} must be a table`);
	}

	if (!typeIs(data.time, "number")) {
		error(`${path}.time must be a number`);
	}
	if (data.name !== undefined && !typeIs(data.name, "string")) {
		error(`${path}.name must be a string`);
	}
	if (!typeIs(data.poses, "table")) {
		error(`${path}.poses must be an array`);
	}

	const poses: NormalizedPoseData[] = [];
	const rawPoses = data.poses as unknown[];
	for (let i = 0; i < rawPoses.size(); i++) {
		poses.push(normalizePoseData(rawPoses[i], `${path}.poses[${i}]`));
	}

	return {
		time: data.time,
		name: data.name as string | undefined,
		poses,
	};
}

function normalizeSequenceData(value: unknown): NormalizedSequenceData {
	const data = asRecord(value);
	if (!data) {
		error("sequenceData must be a table");
	}
	if (!typeIs(data.name, "string")) {
		error("sequenceData.name must be a string");
	}
	if (!typeIs(data.loop, "boolean")) {
		error("sequenceData.loop must be a boolean");
	}
	if (!typeIs(data.priority, "string")) {
		error("sequenceData.priority must be an AnimationPriority name");
	}
	if (!typeIs(data.keyframes, "table")) {
		error("sequenceData.keyframes must be an array");
	}

	const [priority, priorityError] = parseAnimationPriority(data.priority);
	if (priorityError !== undefined || priority === undefined) {
		error(priorityError ?? "Invalid animation priority");
	}

	const keyframes: NormalizedKeyframeData[] = [];
	const rawKeyframes = data.keyframes as unknown[];
	for (let i = 0; i < rawKeyframes.size(); i++) {
		keyframes.push(normalizeKeyframeData(rawKeyframes[i], i));
	}

	return {
		name: data.name,
		loop: data.loop,
		priority,
		keyframes,
	};
}

function applyNormalizedPoseData(parent: Instance, data: NormalizedPoseData): Pose {
	const pose = new Instance("Pose");
	pose.Name = data.name;
	pose.CFrame = arrayToCFrame(data.cframe);

	if (typeIs(data.weight, "number")) {
		pose.Weight = data.weight;
	}

	if (data.easingStyle !== undefined) {
		pose.EasingStyle = data.easingStyle;
	}

	if (data.easingDirection !== undefined) {
		pose.EasingDirection = data.easingDirection;
	}

	pose.Parent = parent;

	for (const child of data.children) {
		applyNormalizedPoseData(pose, child);
	}

	return pose;
}

function applyPoseData(parent: Instance, data: PoseData): Pose {
	return applyNormalizedPoseData(parent, normalizePoseData(data, "poseData"));
}

function serializePose(pose: Pose): PoseData {
	const children: PoseData[] = [];
	for (const child of pose.GetChildren()) {
		if (child.IsA("Pose")) {
			children.push(serializePose(child));
		}
	}

	return {
		name: pose.Name,
		cframe: serializeCFrame(pose.CFrame),
		weight: pose.Weight,
		easingStyle: pose.EasingStyle.Name,
		easingDirection: pose.EasingDirection.Name,
		children,
	};
}

function serializeKeyframe(keyframe: Keyframe) {
	const poses: PoseData[] = [];
	for (const child of keyframe.GetChildren()) {
		if (child.IsA("Pose")) {
			poses.push(serializePose(child));
		}
	}

	return {
		name: keyframe.Name,
		time: keyframe.Time,
		poses,
	};
}

function serializeSequence(sequence: KeyframeSequence) {
	const keyframes: Keyframe[] = [];
	for (const child of sequence.GetChildren()) {
		if (child.IsA("Keyframe")) {
			keyframes.push(child);
		}
	}
	keyframes.sort((a, b) => a.Time < b.Time);

	return {
		name: sequence.Name,
		loop: sequence.Loop,
		priority: sequence.Priority.Name,
		keyframes: keyframes.map((keyframe) => serializeKeyframe(keyframe)),
	};
}

function clearChildren(instance: Instance) {
	for (const child of instance.GetChildren()) {
		child.Destroy();
	}
}

function applySequenceData(sequence: KeyframeSequence, data: NormalizedSequenceData, nameOverride?: string) {
	clearChildren(sequence);
	sequence.Name = nameOverride ?? data.name;
	sequence.Loop = data.loop;
	sequence.Priority = data.priority;

	for (const keyframeData of data.keyframes) {
		const keyframe = new Instance("Keyframe");
		keyframe.Time = keyframeData.time;
		keyframe.Name = keyframeData.name ?? `Keyframe${keyframeData.time}`;
		keyframe.Parent = sequence;

		for (const poseData of keyframeData.poses) {
			applyNormalizedPoseData(keyframe, poseData);
		}
	}
}

function createKeyframeSequence(requestData: Record<string, unknown>) {
	const parentPath = requestData.parentPath as string;
	const name = (requestData.name as string) ?? "KeyframeSequence";
	const loop = requestData.loop === true;
	const [priority, priorityError] = parseAnimationPriority(requestData.priority);

	if (!parentPath) {
		return { error: "parentPath is required" };
	}
	if (priorityError !== undefined || priority === undefined) {
		return { error: priorityError ?? "Invalid animation priority" };
	}

	const parent = getInstanceByPath(parentPath);
	if (!parent) {
		return { error: `Parent instance not found: ${parentPath}` };
	}

	const recordingId = beginRecording(`Create KeyframeSequence ${name}`);
	const [success, result] = pcall(() => {
		const sequence = new Instance("KeyframeSequence");
		sequence.Name = name;
		sequence.Loop = loop;
		sequence.Priority = priority;
		sequence.Parent = parent;

		return {
			success: true,
			sequencePath: getInstancePath(sequence),
			name: sequence.Name,
			loop: sequence.Loop,
			priority: sequence.Priority.Name,
		};
	});

	finishRecording(recordingId, success);
	if (success) return result;
	return { error: `Failed to create KeyframeSequence: ${result}` };
}

function getKeyframeSequence(requestData: Record<string, unknown>) {
	const [sequence, errorMessage] = resolveKeyframeSequence(requestData.sequencePath as string);
	if (!sequence) return { error: errorMessage };

	return {
		success: true,
		sequencePath: getInstancePath(sequence),
		sequenceData: serializeSequence(sequence),
	};
}

function setKeyframeSequence(requestData: Record<string, unknown>) {
	const [sequence, errorMessage] = resolveKeyframeSequence(requestData.sequencePath as string);
	if (!sequence) return { error: errorMessage };
	const [validationSuccess, normalizedOrError] = pcall(() => normalizeSequenceData(requestData.sequenceData));
	if (!validationSuccess) {
		return { error: `Invalid sequenceData: ${normalizedOrError}` };
	}
	const sequenceData = normalizedOrError as NormalizedSequenceData;

	const recordingId = beginRecording(`Set KeyframeSequence ${sequence.Name}`);
	const [success, result] = pcall(() => {
		applySequenceData(sequence, sequenceData);
		return {
			success: true,
			sequencePath: getInstancePath(sequence),
			sequenceData: serializeSequence(sequence),
		};
	});

	finishRecording(recordingId, success);
	if (success) return result;
	return { error: `Failed to set KeyframeSequence: ${result}` };
}

function addAnimationKeyframe(requestData: Record<string, unknown>) {
	const [sequence, errorMessage] = resolveKeyframeSequence(requestData.sequencePath as string);
	if (!sequence) return { error: errorMessage };
	const time = requestData.time;
	if (!typeIs(time, "number")) return { error: "time is required" };
	const name = (requestData.name as string | undefined) ?? `Keyframe${time}`;

	const recordingId = beginRecording(`Add Keyframe ${name}`);
	const [success, result] = pcall(() => {
		const keyframe = new Instance("Keyframe");
		keyframe.Name = name;
		keyframe.Time = time;
		keyframe.Parent = sequence;

		return {
			success: true,
			sequencePath: getInstancePath(sequence),
			keyframePath: getInstancePath(keyframe),
			keyframe: serializeKeyframe(keyframe),
		};
	});

	finishRecording(recordingId, success);
	if (success) return result;
	return { error: `Failed to add Keyframe: ${result}` };
}

function updateAnimationKeyframe(requestData: Record<string, unknown>) {
	const [keyframe, errorMessage] = resolveKeyframe(requestData.keyframePath as string);
	if (!keyframe) return { error: errorMessage };
	const updates = requestData.updates as KeyframeData;
	if (!asRecord(updates)) return { error: "updates are required" };

	const recordingId = beginRecording(`Update Keyframe ${keyframe.Name}`);
	const [success, result] = pcall(() => {
		if (updates.name !== undefined) {
			if (!typeIs(updates.name, "string")) error("updates.name must be a string");
			keyframe.Name = updates.name;
		}
		if (updates.time !== undefined) {
			if (!typeIs(updates.time, "number")) error("updates.time must be a number");
			keyframe.Time = updates.time;
		}

		return {
			success: true,
			keyframePath: getInstancePath(keyframe),
			keyframe: serializeKeyframe(keyframe),
		};
	});

	finishRecording(recordingId, success);
	if (success) return result;
	return { error: `Failed to update Keyframe: ${result}` };
}

function removeAnimationKeyframe(requestData: Record<string, unknown>) {
	const [keyframe, errorMessage] = resolveKeyframe(requestData.keyframePath as string);
	if (!keyframe) return { error: errorMessage };
	const keyframePath = getInstancePath(keyframe);
	const sequencePath = keyframe.Parent ? getInstancePath(keyframe.Parent) : undefined;

	const recordingId = beginRecording(`Remove Keyframe ${keyframe.Name}`);
	const [success, result] = pcall(() => {
		keyframe.Destroy();
		return {
			success: true,
			keyframePath,
			sequencePath,
		};
	});

	finishRecording(recordingId, success);
	if (success) return result;
	return { error: `Failed to remove Keyframe: ${result}` };
}

function addAnimationPose(requestData: Record<string, unknown>) {
	const [keyframe, keyframeError] = resolveKeyframe(requestData.keyframePath as string);
	if (!keyframe) return { error: keyframeError };
	const poseData = requestData.poseData as PoseData;
	if (!asRecord(poseData)) return { error: "poseData is required" };

	let parent: Instance = keyframe;
	const parentPosePath = requestData.parentPosePath as string | undefined;
	if (parentPosePath !== undefined && parentPosePath !== "") {
		const [parentPose, poseError] = resolvePose(parentPosePath);
		if (!parentPose) return { error: poseError };
		if (!parentPose.IsDescendantOf(keyframe)) {
			return { error: "parentPosePath must be a descendant of keyframePath" };
		}
		parent = parentPose;
	}

	const recordingId = beginRecording(`Add Pose ${poseData.name ?? "Pose"}`);
	const [success, result] = pcall(() => {
		const pose = applyPoseData(parent, poseData);
		return {
			success: true,
			keyframePath: getInstancePath(keyframe),
			parentPath: getInstancePath(parent),
			posePath: getInstancePath(pose),
			poseData: serializePose(pose),
		};
	});

	finishRecording(recordingId, success);
	if (success) return result;
	return { error: `Failed to add Pose: ${result}` };
}

function updateAnimationPose(requestData: Record<string, unknown>) {
	const [pose, errorMessage] = resolvePose(requestData.posePath as string);
	if (!pose) return { error: errorMessage };
	const updates = requestData.updates as PoseData;
	if (!asRecord(updates)) return { error: "updates are required" };

	const recordingId = beginRecording(`Update Pose ${pose.Name}`);
	const warnings: string[] = [];
	const [success, result] = pcall(() => {
		if (updates.name !== undefined) {
			if (!typeIs(updates.name, "string")) error("updates.name must be a string");
			pose.Name = updates.name;
		}
		if (updates.cframe !== undefined) {
			pose.CFrame = arrayToCFrame(updates.cframe);
		}
		if (updates.weight !== undefined) {
			if (!typeIs(updates.weight, "number")) error("updates.weight must be a number");
			pose.Weight = updates.weight;
		}

		const [style, styleWarning] = parsePoseEasingStyle(updates.easingStyle);
		if (style !== undefined) {
			pose.EasingStyle = style;
		} else if (styleWarning !== undefined) {
			warnings.push(styleWarning);
		}

		const [direction, directionWarning] = parsePoseEasingDirection(updates.easingDirection);
		if (direction !== undefined) {
			pose.EasingDirection = direction;
		} else if (directionWarning !== undefined) {
			warnings.push(directionWarning);
		}

		return {
			success: true,
			posePath: getInstancePath(pose),
			poseData: serializePose(pose),
			warnings,
		};
	});

	finishRecording(recordingId, success);
	if (success) return result;
	return { error: `Failed to update Pose: ${result}` };
}

function removeAnimationPose(requestData: Record<string, unknown>) {
	const [pose, errorMessage] = resolvePose(requestData.posePath as string);
	if (!pose) return { error: errorMessage };
	const posePath = getInstancePath(pose);
	const parentPath = pose.Parent ? getInstancePath(pose.Parent) : undefined;

	const recordingId = beginRecording(`Remove Pose ${pose.Name}`);
	const [success, result] = pcall(() => {
		pose.Destroy();
		return {
			success: true,
			posePath,
			parentPath,
		};
	});

	finishRecording(recordingId, success);
	if (success) return result;
	return { error: `Failed to remove Pose: ${result}` };
}

function exportAnimationSequence(requestData: Record<string, unknown>) {
	return getKeyframeSequence(requestData);
}

function importAnimationSequence(requestData: Record<string, unknown>) {
	const parentPath = requestData.parentPath as string;
	const name = requestData.name as string | undefined;

	if (!parentPath) return { error: "parentPath is required" };
	const [validationSuccess, normalizedOrError] = pcall(() => normalizeSequenceData(requestData.sequenceData));
	if (!validationSuccess) {
		return { error: `Invalid sequenceData: ${normalizedOrError}` };
	}
	const sequenceData = normalizedOrError as NormalizedSequenceData;

	const parent = getInstanceByPath(parentPath);
	if (!parent) return { error: `Parent instance not found: ${parentPath}` };

	const recordingId = beginRecording(`Import KeyframeSequence ${name ?? sequenceData.name ?? "KeyframeSequence"}`);
	let createdSequence: KeyframeSequence | undefined;
	const [success, result] = pcall(() => {
		const sequence = new Instance("KeyframeSequence");
		createdSequence = sequence;
		applySequenceData(sequence, sequenceData, name);
		sequence.Parent = parent;

		return {
			success: true,
			sequencePath: getInstancePath(sequence),
			sequenceData: serializeSequence(sequence),
		};
	});

	if (!success && createdSequence) {
		pcall(() => {
			createdSequence!.Destroy();
		});
	}

	finishRecording(recordingId, success);
	if (success) return result;
	return { error: `Failed to import KeyframeSequence: ${result}` };
}

function identityCFrame(): number[] {
	return serializeCFrame(new CFrame());
}

function translatedCFrame(x: number, y: number, z: number): number[] {
	return serializeCFrame(new CFrame(x, y, z));
}

function rotatedCFrame(x: number, y: number, z: number): number[] {
	return serializeCFrame(CFrame.Angles(math.rad(x), math.rad(y), math.rad(z)));
}

function makeTemplateData(templateName: string, createdName?: string): SequenceData | undefined {
	const template = templateName.lower();
	const name = createdName ?? `${templateName}Template`;
	const identity = identityCFrame();

	if (template === "idle") {
		return {
			name,
			loop: true,
			priority: "Idle",
			keyframes: [
				{ time: 0, name: "Start", poses: [] },
				{ time: 1, name: "End", poses: [] },
			],
		};
	}

	if (template === "wave") {
		return {
			name,
			loop: false,
			priority: "Action",
			keyframes: [
				{ time: 0, name: "Start", poses: [{ name: "RightShoulder", cframe: identity, children: [] }] },
				{ time: 0.35, name: "Raise", poses: [{ name: "RightShoulder", cframe: rotatedCFrame(0, 0, -70), children: [] }] },
				{ time: 0.7, name: "WaveOut", poses: [{ name: "RightShoulder", cframe: rotatedCFrame(0, 0, -45), children: [] }] },
				{ time: 1.05, name: "WaveIn", poses: [{ name: "RightShoulder", cframe: rotatedCFrame(0, 0, -80), children: [] }] },
				{ time: 1.4, name: "End", poses: [{ name: "RightShoulder", cframe: identity, children: [] }] },
			],
		};
	}

	if (template === "bounce") {
		return {
			name,
			loop: true,
			priority: "Movement",
			keyframes: [
				{ time: 0, name: "Down", poses: [{ name: "Root", cframe: translatedCFrame(0, -0.15, 0), children: [] }] },
				{ time: 0.3, name: "Up", poses: [{ name: "Root", cframe: translatedCFrame(0, 0.25, 0), children: [] }] },
				{ time: 0.6, name: "Down", poses: [{ name: "Root", cframe: translatedCFrame(0, -0.15, 0), children: [] }] },
			],
		};
	}

	if (template === "rotate") {
		return {
			name,
			loop: true,
			priority: "Action",
			keyframes: [
				{ time: 0, name: "Start", poses: [{ name: "Root", cframe: identity, children: [] }] },
				{ time: 0.5, name: "HalfTurn", poses: [{ name: "Root", cframe: rotatedCFrame(0, 180, 0), children: [] }] },
				{ time: 1, name: "FullTurn", poses: [{ name: "Root", cframe: rotatedCFrame(0, 360, 0), children: [] }] },
			],
		};
	}

	if (template === "walk_starter") {
		return {
			name,
			loop: true,
			priority: "Movement",
			keyframes: [
				{ time: 0, name: "LeftStep", poses: [] },
				{ time: 0.5, name: "RightStep", poses: [] },
				{ time: 1, name: "LeftStep", poses: [] },
			],
		};
	}

	return undefined;
}

function createAnimationTemplate(requestData: Record<string, unknown>) {
	const parentPath = requestData.parentPath as string;
	const templateName = requestData.templateName as string;
	if (!parentPath || !templateName) {
		return { error: "parentPath and templateName are required" };
	}

	const sequenceData = makeTemplateData(templateName, requestData.name as string | undefined);
	if (!sequenceData) {
		return { error: `Unsupported animation template: ${templateName}` };
	}

	return importAnimationSequence({
		parentPath,
		sequenceData,
		name: requestData.name,
	});
}

function bakeKeyframeSequenceToAnimation(requestData: Record<string, unknown>) {
	const [sequence, sequenceError] = resolveKeyframeSequence(requestData.sequencePath as string);
	if (!sequence) return { error: sequenceError };
	const parentPath = requestData.parentPath as string;
	if (!parentPath) return { error: "parentPath is required" };

	const parent = getInstanceByPath(parentPath);
	if (!parent) return { error: `Parent instance not found: ${parentPath}` };

	const name = (requestData.name as string | undefined) ?? `${sequence.Name}Animation`;
	const sequenceData = serializeSequence(sequence);
	const recordingId = beginRecording(`Bake KeyframeSequence ${sequence.Name}`);
	const [success, result] = pcall(() => {
		const animation = new Instance("Animation");
		animation.Name = name;
		animation.SetAttribute("SourceKeyframeSequence", getInstancePath(sequence));
		animation.SetAttribute("SequenceData", HttpService.JSONEncode(sequenceData));
		animation.Parent = parent;

		return {
			success: true,
			sequencePath: getInstancePath(sequence),
			animationPath: getInstancePath(animation),
			name: animation.Name,
			sequenceData,
		};
	});

	finishRecording(recordingId, success);
	if (success) return result;
	return { error: `Failed to bake KeyframeSequence: ${result}` };
}

export = {
	arrayToCFrame,
	serializeCFrame,
	applyPoseData,
	serializePose,
	serializeSequence,
	createKeyframeSequence,
	getKeyframeSequence,
	setKeyframeSequence,
	addAnimationKeyframe,
	updateAnimationKeyframe,
	removeAnimationKeyframe,
	addAnimationPose,
	updateAnimationPose,
	removeAnimationPose,
	exportAnimationSequence,
	importAnimationSequence,
	createAnimationTemplate,
	bakeKeyframeSequenceToAnimation,
};
