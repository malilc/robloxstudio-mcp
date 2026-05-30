import Utils from "../Utils";

const { getInstanceByPath, getInstancePath } = Utils;

type ResolvedRig = {
	target: Instance;
	root: Instance;
	owner?: Humanoid | AnimationController;
	animator?: Animator;
};

function findFirstDescendantWhichIsA(root: Instance, className: keyof Instances): Instance | undefined {
	for (const descendant of root.GetDescendants()) {
		if (descendant.IsA(className)) {
			return descendant;
		}
	}
	return undefined;
}

function resolveRigRoot(target: Instance): ResolvedRig {
	let owner: Humanoid | AnimationController | undefined;
	let animator: Animator | undefined;
	let root = target;

	if (target.IsA("Model")) {
		const humanoid = findFirstDescendantWhichIsA(target, "Humanoid") as Humanoid | undefined;
		const controller = findFirstDescendantWhichIsA(target, "AnimationController") as AnimationController | undefined;
		const existingAnimator = findFirstDescendantWhichIsA(target, "Animator") as Animator | undefined;
		owner = humanoid ?? controller;
		animator = owner ? owner.FindFirstChildOfClass("Animator") : existingAnimator;
	} else if (target.IsA("Humanoid") || target.IsA("AnimationController")) {
		owner = target;
		animator = target.FindFirstChildOfClass("Animator");
		if (target.Parent) root = target.Parent;
	} else if (target.IsA("Animator")) {
		animator = target;
		const parent = target.Parent;
		if (parent && (parent.IsA("Humanoid") || parent.IsA("AnimationController"))) {
			owner = parent;
			if (parent.Parent) root = parent.Parent;
		} else if (parent) {
			root = parent;
		}
	}

	return { target, root, owner, animator };
}

function collectMotor6D(root: Instance) {
	const joints: Record<string, unknown>[] = [];
	for (const descendant of root.GetDescendants()) {
		if (descendant.IsA("Motor6D")) {
			joints.push({
				name: descendant.Name,
				path: getInstancePath(descendant),
				part0: descendant.Part0 ? getInstancePath(descendant.Part0) : undefined,
				part1: descendant.Part1 ? getInstancePath(descendant.Part1) : undefined,
			});
		}
	}
	return joints;
}

function classifyRig(jointNames: Record<string, boolean>): string {
	if (
		jointNames["Left Shoulder"] &&
		jointNames["Right Shoulder"] &&
		jointNames["Left Hip"] &&
		jointNames["Right Hip"]
	) {
		return "R6";
	}
	if (jointNames.LeftShoulder && jointNames.RightShoulder && jointNames.Waist) {
		return "R15";
	}
	return "custom";
}

function collectPoseNames(sequence: KeyframeSequence) {
	const poseNames: string[] = [];
	const seen: Record<string, boolean> = {};

	function visitPose(pose: Pose) {
		if (!seen[pose.Name]) {
			seen[pose.Name] = true;
			poseNames.push(pose.Name);
		}

		for (const child of pose.GetChildren()) {
			if (child.IsA("Pose")) {
				visitPose(child);
			}
		}
	}

	for (const keyframe of sequence.GetChildren()) {
		if (keyframe.IsA("Keyframe")) {
			for (const child of keyframe.GetChildren()) {
				if (child.IsA("Pose")) {
					visitPose(child);
				}
			}
		}
	}

	return poseNames;
}

function analyzeCompatibility(
	jointNames: Record<string, boolean>,
	jointNameList: string[],
	jointCount: number,
	sequencePath?: string,
) {
	const missingPoseNames: string[] = [];
	const extraPoseNames: string[] = [];
	const warnings: string[] = [];
	let invalidSequence = false;

	if (sequencePath !== undefined && sequencePath !== "") {
		const sequence = getInstanceByPath(sequencePath);
		if (!sequence) {
			invalidSequence = true;
			warnings.push(`KeyframeSequence not found: ${sequencePath}`);
		} else if (!sequence.IsA("KeyframeSequence")) {
			invalidSequence = true;
			warnings.push(`Instance is not a KeyframeSequence: ${sequencePath}`);
		} else {
			const poseNames = collectPoseNames(sequence);
			const poseNameLookup: Record<string, boolean> = {};
			for (const poseName of poseNames) {
				poseNameLookup[poseName] = true;
				if (!jointNames[poseName]) {
					extraPoseNames.push(poseName);
				}
			}
			for (const jointName of jointNameList) {
				if (!poseNameLookup[jointName]) {
					missingPoseNames.push(jointName);
				}
			}
		}
	}

	const matchedJointCount = math.max(0, jointCount - missingPoseNames.size());
	const comparedNameCount = matchedJointCount + missingPoseNames.size() + extraPoseNames.size();
	const score = sequencePath !== undefined && sequencePath !== ""
		? invalidSequence ? 0 : comparedNameCount > 0 ? matchedJointCount / comparedNameCount : 0
		: jointCount > 0 ? 1 : 0;

	return {
		score,
		missingPoseNames,
		extraPoseNames,
		warnings,
	};
}

function analyzeAnimationRig(requestData: Record<string, unknown>) {
	const rigPath = requestData.rigPath as string;
	const sequencePath = requestData.sequencePath as string | undefined;
	if (!rigPath) return { error: "rigPath is required" };

	const target = getInstanceByPath(rigPath);
	if (!target) return { error: `Rig target not found: ${rigPath}` };

	const resolved = resolveRigRoot(target);
	const joints = collectMotor6D(resolved.root);
	const jointNames: Record<string, boolean> = {};
	const jointNameList: string[] = [];
	for (const joint of joints) {
		const jointName = joint.name as string;
		if (!jointNames[jointName]) {
			jointNames[jointName] = true;
			jointNameList.push(jointName);
		}
	}

	const compatibility = analyzeCompatibility(jointNames, jointNameList, joints.size(), sequencePath);
	const warnings = compatibility.warnings;
	if (joints.size() === 0) {
		warnings.push("No Motor6D joints found");
	}

	return {
		success: true,
		rigPath: getInstancePath(resolved.root),
		requestedPath: getInstancePath(target),
		rigType: classifyRig(jointNames),
		motor6DCount: joints.size(),
		joints,
		ownerPath: resolved.owner ? getInstancePath(resolved.owner) : undefined,
		animatorPath: resolved.animator ? getInstancePath(resolved.animator) : undefined,
		recommendedTarget: getInstancePath(resolved.root),
		sequencePath: sequencePath !== undefined && sequencePath !== "" ? sequencePath : undefined,
		compatibility: {
			score: compatibility.score,
			missingPoseNames: compatibility.missingPoseNames,
			extraPoseNames: compatibility.extraPoseNames,
		},
		warnings,
	};
}

export = { analyzeAnimationRig };
