// Embed the provider models, instructions and tool schema in the connector.
import { models, OpenAITemplate, AnthropicTemplate } from "../src/models.ts";
console.log(
  'let providerTemplates = #"' +
    JSON.stringify({ OpenAI: OpenAITemplate, Anthropic: AnthropicTemplate }) +
    '"#',
);
console.log('let speechModel = "' + models.OpenAI.speech + '"');
