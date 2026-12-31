export interface ResponsesContentPart {
  type?: string;
  text?: string;
  filename?: string;
  file_data?: string;
  file?: { filename?: string; file_data?: string };
  input_file?: { filename?: string; file_data?: string };
}

export interface ResponsesRequest {
  input?: Array<{
    role?: string;
    content?: string | ResponsesContentPart[];
  }>;
  text?: {
    format?: {
      type?: string;
      name?: string;
      strict?: boolean;
      schema?: Record<string, any>;
    };
  };
  background?: boolean;
  store?: boolean;
}

export function userInput(request: ResponsesRequest) {
  return request.input?.find((item) => item.role === 'user');
}

export function userInputText(request: ResponsesRequest): string {
  const content = userInput(request)?.content;
  if (typeof content === 'string') return content;
  return Array.isArray(content)
    ? content
        .filter((part) => part.type === 'input_text')
        .map((part) => part.text ?? '')
        .join('\n')
    : '';
}

export function responsesCompleted(text: string, id = 'resp_e2e_fixture') {
  return {
    id,
    status: 'completed',
    output: [{ type: 'message', content: [{ type: 'output_text', text }] }]
  };
}

/** Every date the weekly planner asks for, so a synthetic plan can answer the whole range. */
export function requestedPlanDates(prompt: string): string[] {
  const range = prompt.match(/Del (\d{4}-\d{2}-\d{2}) al (\d{4}-\d{2}-\d{2})/);
  if (!range) return [];
  const dates: string[] = [];
  for (let day = Date.parse(range[1]); day <= Date.parse(range[2]); day += 86_400_000) {
    dates.push(new Date(day).toISOString().slice(0, 10));
  }
  return dates;
}
