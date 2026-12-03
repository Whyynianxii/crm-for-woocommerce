import {
  LlmCompletionResult,
  LlmMessage,
  LlmPort,
  LlmToolDefinition,
} from '../../application/ports/llm.port';

export class MockLlmAdapter implements LlmPort {
  async completeWithTools(params: {
    systemPrompt: string;
    messages: LlmMessage[];
    tools: LlmToolDefinition[];
    agentType: 'insight' | 'outreach' | 'segment';
  }): Promise<LlmCompletionResult> {
    if (params.agentType === 'segment') {
      const prompt = extractFirstUserText(params.messages).toLowerCase();
      const conditions: Array<Record<string, unknown>> = [];

      if (
        prompt.includes('vip') ||
        prompt.includes('high') ||
        prompt.includes('200') ||
        prompt.includes('100')
      ) {
        const thresholdMatch = prompt.match(/\$?(\d+)/);
        const dollars = thresholdMatch ? Number(thresholdMatch[1]) : 100;
        conditions.push({ field: 'ltvCents', operator: 'gte', value: dollars * 100 });
      }
      if (
        prompt.includes('60') ||
        prompt.includes('inactive') ||
        prompt.includes('churn') ||
        prompt.includes('risk')
      ) {
        conditions.push({ field: 'daysSinceLastOrder', operator: 'gte', value: 60 });
      }
      if (prompt.includes('repeat') || prompt.includes('loyal')) {
        conditions.push({ field: 'ordersCount', operator: 'gte', value: 2 });
      }
      if (prompt.includes('consent') || prompt.includes('email')) {
        conditions.push({ field: 'marketingConsent', operator: 'eq', value: true });
      }
      if (conditions.length === 0) {
        conditions.push({ field: 'ordersCount', operator: 'gte', value: 1 });
      }

      return {
        stopReason: 'end_turn',
        text: JSON.stringify({
          suggestedName:
            prompt.includes('60') || prompt.includes('inactive')
              ? 'At-Risk 60+ Days'
              : 'High-Value Repeat Buyers',
          description: `Compiled from natural-language query: "${extractFirstUserText(params.messages)}"`,
          rules: {
            combinator: 'AND',
            conditions,
          },
        }),
      };
    }

    // Step 1 for insight & outreach: request read-only tools deterministically
    const hasToolResults = params.messages.some((m) => m.role === 'tool_result');
    if (!hasToolResults && params.tools.length > 0) {
      const firstPrompt = extractFirstUserText(params.messages);
      const idMatch = firstPrompt.match(/[0-9a-f]{8}-[0-9a-f-]{27}/i);
      const customerId = idMatch?.[0] ?? 'unknown';
      return {
        stopReason: 'tool_use',
        toolCalls: [
          { id: 'mock-call-1', name: 'get_customer', input: { customerId } },
          { id: 'mock-call-2', name: 'get_orders', input: { customerId } },
          { id: 'mock-call-3', name: 'get_communications', input: { customerId } },
        ],
      };
    }

    // Step 2: parse returned tool results to generate grounded output
    const customerData = parseToolJson(params.messages, 'get_customer') as {
      firstName?: string;
      lastName?: string;
      ltvCents?: number;
      ordersCount?: number;
      rfm?: { segment?: string };
    };
    const ordersData =
      (parseToolJson(params.messages, 'get_orders') as Array<{
        orderNumber?: string;
        status?: string;
      }>) ?? [];

    const name =
      `${customerData?.firstName ?? 'Valued'} ${customerData?.lastName ?? 'Customer'}`.trim();
    const ltvDollars = ((customerData?.ltvCents ?? 0) / 100).toFixed(2);
    const segment = customerData?.rfm?.segment ?? 'prospect';
    const latestOrder = ordersData[0]?.orderNumber ?? 'recent order';

    if (params.agentType === 'insight') {
      const riskLevel =
        segment === 'at_risk' || segment === 'hibernating'
          ? 'high'
          : segment === 'potential_loyalist'
            ? 'medium'
            : 'low';
      return {
        stopReason: 'end_turn',
        text: JSON.stringify({
          summary: `${name} has ${customerData?.ordersCount ?? 0} qualifying order(s) totaling $${ltvDollars} LTV and is currently in the "${segment}" RFM tier (latest: #${latestOrder}).`,
          riskLevel,
          nextBestAction:
            riskLevel === 'high'
              ? 'Send a personalized win-back check-in with curated product recommendations.'
              : 'Invite to VIP loyalty follow-up and request a review on their latest purchase.',
          talkingPoints: [
            `Lifetime spend: $${ltvDollars} across ${customerData?.ordersCount ?? 0} orders`,
            `Current RFM segment: ${segment}`,
            `Reference order #${latestOrder} in outreach`,
          ],
        }),
      };
    }

    return {
      stopReason: 'end_turn',
      text: JSON.stringify({
        subject: `A quick thank-you regarding order #${latestOrder}`,
        bodyHtml: `<p>Hi ${customerData?.firstName || 'there'},</p><p>Thank you for being one of our valued customers! Following your order <strong>#${latestOrder}</strong>, we wanted to share a personalized tip to get the most from your gear.</p><p>Warm regards,<br/>Customer Care Team</p>`,
        rationale: `Personalized using customer's ${segment} RFM tier ($${ltvDollars} LTV) and order #${latestOrder}. Requires human review before sending.`,
      }),
    };
  }
}

function extractFirstUserText(messages: LlmMessage[]): string {
  const first = messages.find((m) => m.role === 'user');
  return first && first.role === 'user' ? first.content : '';
}

function parseToolJson(messages: LlmMessage[], toolName: string): unknown {
  const msg = messages.find((m) => m.role === 'tool_result' && m.name === toolName);
  if (!msg || msg.role !== 'tool_result') return null;
  const cleaned = msg.content.replace(/<\/?untrusted_crm_data>/g, '').trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    return null;
  }
}
