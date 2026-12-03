import Anthropic from '@anthropic-ai/sdk';
import {
  LlmCompletionResult,
  LlmMessage,
  LlmPort,
  LlmToolDefinition,
} from '../../application/ports/llm.port';

export class AnthropicLlmAdapter implements LlmPort {
  private readonly client: Anthropic;

  constructor(
    apiKey: string,
    private readonly model: string,
  ) {
    this.client = new Anthropic({ apiKey });
  }

  async completeWithTools(params: {
    systemPrompt: string;
    messages: LlmMessage[];
    tools: LlmToolDefinition[];
    agentType: 'insight' | 'outreach' | 'segment';
  }): Promise<LlmCompletionResult> {
    const anthropicMessages: Anthropic.MessageParam[] = params.messages.map((m) => {
      if (m.role === 'user') {
        return { role: 'user', content: m.content };
      }
      if (m.role === 'assistant') {
        const blocks: Anthropic.ContentBlockParam[] = [];
        if (m.content) {
          blocks.push({ type: 'text', text: m.content });
        }
        for (const tc of m.toolCalls ?? []) {
          blocks.push({
            type: 'tool_use',
            id: tc.id,
            name: tc.name,
            input: tc.input,
          });
        }
        return { role: 'assistant', content: blocks };
      }
      return {
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: m.toolCallId,
            content: m.content,
          },
        ],
      };
    });

    const response = await this.client.messages.create({
      model: this.model,
      max_tokens: 1024,
      system: params.systemPrompt,
      messages: anthropicMessages,
      tools: params.tools.map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: t.inputSchema as Anthropic.Tool.InputSchema,
      })),
    });

    const textBlocks = response.content
      .filter((b): b is Anthropic.TextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('\n');

    const toolUses = response.content.filter(
      (b): b is Anthropic.ToolUseBlock => b.type === 'tool_use',
    );

    if (response.stop_reason === 'tool_use' && toolUses.length > 0) {
      return {
        stopReason: 'tool_use',
        text: textBlocks,
        toolCalls: toolUses.map((t) => ({
          id: t.id,
          name: t.name,
          input: (t.input ?? {}) as Record<string, unknown>,
        })),
      };
    }

    return {
      stopReason: 'end_turn',
      text: textBlocks,
    };
  }
}
