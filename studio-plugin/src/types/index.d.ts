/// <reference types="@rbxts/types/plugin" />

export interface PluginDiagnostic {
	code: string;
	severity: "info" | "warning" | "error";
	message: string;
	instanceIds?: string[];
}

export interface ServerConnectionInfo {
	serverVersion?: string;
	assignedRole?: string;
	diagnostics: PluginDiagnostic[];
}

export interface Connection {
	port: number;
	serverUrl: string;
	isActive: boolean;
	pollInterval: number;
	lastPoll: number;
	consecutiveFailures: number;
	maxFailuresBeforeError: number;
	lastSuccessfulConnection: number;
	currentRetryDelay: number;
	maxRetryDelay: number;
	retryBackoffMultiplier: number;
	lastHttpOk: boolean;
	lastMcpOk: boolean;
	mcpWaitStartTime?: number;
	isPolling: boolean;
	heartbeatConnection?: RBXScriptConnection;
	assignedRole?: string;
	serverInfo?: ServerConnectionInfo;
}

export interface RequestData {
	[key: string]: unknown;
}

export interface RequestPayload {
	endpoint: string;
	data?: RequestData;
}

export interface PollResponse {
	mcpConnected: boolean;
	request?: RequestPayload;
	requestId?: string;
	serverVersion?: string;
	diagnostics?: PluginDiagnostic[];
	warnings?: PluginDiagnostic[];
}

export interface ReadyResponse {
	success: boolean;
	serverVersion?: string;
	assignedRole?: string;
	diagnostics?: PluginDiagnostic[];
}

declare global {
	function loadstring(code: string): LuaTuple<[(() => unknown) | undefined, string?]>;
}
