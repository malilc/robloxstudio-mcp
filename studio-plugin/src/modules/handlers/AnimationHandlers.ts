import { HttpService } from "@rbxts/services";
import Utils from "../Utils";
import Recording from "../Recording";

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
	stopAnimationPreview,
};
