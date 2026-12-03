export interface LlmToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface LlmToolCall {
  id: string;
  name: string;
  input: Record<string, unknown>;
}

export type LlmMessage =
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string; toolCalls?: LlmToolCall[] }
  | { role: 'tool_result'; toolCallId: string; name: string; content: string };

export interface LlmCompletionResult {
  stopReason: 'tool_use' | 'end_turn';
  text?: string;
  toolCalls?: LlmToolCall[];
}

export interface LlmPort {
  completeWithTools(params: {
    systemPrompt: string;
    messages: LlmMessage[];
    tools: LlmToolDefinition[];
    agentType: 'insight' | 'outreach' | 'segment';
  }): Promise<LlmCompletionResult>;
}

export const LLM_PORT = Symbol('LLM_PORT');
