// The app's WebSocket protocol (START, BODY, END) and its REST API.
export const api = (apiUrl, token) => async (method, path, body) => {
  const response = await fetch(apiUrl + path, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body && { 'Content-Type': 'application/json' }) },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status}`);
  return response.status === 204 ? null : response.json();
};

export const userMessage = (model, body, parentMessageId) => ({
  role: 'user',
  content: [{ contentType: 'text', body }],
  model,
  feedback: null,
  usedChunks: null,
  thinkingLog: null,
  parentMessageId,
});

/** Send one message and collect the streamed answer, for up to `timeoutMs`. */
export const post = (wsUrl, token, input, { timeoutMs = 5 * 60_000 } = {}) =>
  new Promise((resolve) => {
    const started = Date.now();
    const result = { ttftMs: null, text: '', reasoningEvents: 0, error: null };
    let ended = false;
    const ws = new WebSocket(`${wsUrl}?token=${encodeURIComponent(token)}`);
    const timer = setTimeout(() => {
      result.error ??= `no end after ${timeoutMs} ms`;
      ws.close();
    }, timeoutMs);
    const payload = JSON.stringify({ ...input, token });
    ws.onopen = () => ws.send(JSON.stringify({ step: 'START', token }));
    ws.onmessage = ({ data }) => {
      if (data === '' || data === 'Message sent.') return;
      if (data === 'Session started.') return ws.send(JSON.stringify({ step: 'BODY', index: 0, part: payload }));
      if (data === 'Message part received.') return ws.send(JSON.stringify({ step: 'END', token }));
      let frame;
      try {
        frame = JSON.parse(data);
      } catch {
        result.error = `unexpected frame ${JSON.stringify(String(data).slice(0, 80))}`;
        return ws.close();
      }
      if (frame.status === 'STREAMING') {
        result.ttftMs ??= Date.now() - started;
        result.text += frame.completion;
      } else if (frame.status === 'REASONING') result.reasoningEvents += 1;
      else if (frame.status === 'STREAMING_END') {
        ended = true;
        ws.close();
      }
      else if (frame.status === 'ERROR') {
        result.error = `${frame.code}: ${frame.reason}`;
        ws.close();
      } else if (frame.message && frame.message !== 'Endpoint request timed out') {
        result.error = frame.message;
        ws.close();
      }
    };
    ws.onclose = () => {
      clearTimeout(timer);
      // A network drop or a closing API Gateway ends the answer early.
      if (!ended) result.error ??= 'closed before STREAMING_END';
      resolve({ ...result, totalMs: Date.now() - started });
    };
  });

/**
 * The model of a single-model check: the requested one, else the deployment's
 * default model, so that the checks run on any deployment.
 */
export const checkModel = async (apiUrl, token, requested) => {
  const config = await api(apiUrl, token)('GET', '/config/global');
  const offered = config.models.map((m) => m.modelId);
  const modelId = requested ?? config.defaultModel;
  if (!offered.includes(modelId)) throw new Error(`model ${modelId} is not offered by this deployment`);
  return { modelId, offered, models: config.models, labels: config.modelLabels };
};
