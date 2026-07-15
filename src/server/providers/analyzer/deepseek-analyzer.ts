import type { AnalysisResult } from "@/lib/domain/types";

import {
  AnalyzerOutputError,
  opportunitySuggestionsJsonSchema,
  parseAnalyzerOutputText,
} from "./openai-analyzer";
import { buildAnalyzerMessages, type AnalyzerMessage } from "./prompt";
import type { AnalysisContext, OpportunityAnalyzer } from "./types";

export interface DeepSeekAnalyzerRequest {
  model: string;
  messages: AnalyzerMessage[];
  response_format: { type: "json_object" };
  temperature: number;
  max_tokens: number;
}

export interface DeepSeekAnalyzerResponse {
  choices?: Array<{
    finish_reason?: unknown;
    message?: { content?: unknown };
  }>;
}

export interface DeepSeekAnalyzerClient {
  chat: {
    completions: {
      create(
        input: DeepSeekAnalyzerRequest,
      ): PromiseLike<DeepSeekAnalyzerResponse>;
    };
  };
}

function deepSeekMessages(input: AnalysisContext): AnalyzerMessage[] {
  const messages = buildAnalyzerMessages(input);
  const schemaInstruction = [
    "Return only one valid JSON object. Do not use Markdown code fences.",
    "The JSON object must match this JSON Schema exactly:",
    JSON.stringify(opportunitySuggestionsJsonSchema),
  ].join("\n");

  return messages.map((message, index) =>
    index === 0
      ? { ...message, content: `${message.content}\n\n${schemaInstruction}` }
      : message,
  );
}

export class DeepSeekOpportunityAnalyzer implements OpportunityAnalyzer {
  constructor(
    private readonly client: DeepSeekAnalyzerClient,
    private readonly model: string,
  ) {}

  async analyze(input: AnalysisContext): Promise<AnalysisResult> {
    let originalFailure: unknown;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const response = await this.client.chat.completions.create({
          model: this.model,
          messages: deepSeekMessages(input),
          response_format: { type: "json_object" },
          temperature: 0,
          max_tokens: 8_192,
        });
        const choice = response.choices?.[0];
        if (choice?.finish_reason === "length") {
          throw new Error("DeepSeek structured output exceeded max_tokens");
        }
        return parseAnalyzerOutputText(
          choice?.message?.content,
          input,
          "DeepSeek",
        );
      } catch (error) {
        originalFailure ??= error;
      }
    }

    throw new AnalyzerOutputError(
      "Opportunity analysis failed after 2 attempts",
      originalFailure,
    );
  }
}
