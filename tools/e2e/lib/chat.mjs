// The app's WebSocket protocol (START, BODY, END) and its REST API.
export const api = (apiUrl, token) => async (method, path, body) => {
  const response = await fetch(apiUrl + path, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body && { 'Content-Type': 'application/json' }) },
    body: body && JSON.stringify(body),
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

/** Send one message and collect the streamed answer. */
export const post = (wsUrl, token, input) =>
  new Promise((resolve) => {
    const started = Date.now();
    const result = { ttftMs: null, text: '', reasoningEvents: 0, error: null };
    const ws = new WebSocket(`${wsUrl}?token=${encodeURIComponent(token)}`);
    const payload = JSON.stringify({ ...input, token });
    ws.onopen = () => ws.send(JSON.stringify({ step: 'START', token }));
    ws.onmessage = ({ data }) => {
      if (data === '' || data === 'Message sent.') return;
      if (data === 'Session started.') return ws.send(JSON.stringify({ step: 'BODY', index: 0, part: payload }));
      if (data === 'Message part received.') return ws.send(JSON.stringify({ step: 'END', token }));
      const frame = JSON.parse(data);
      if (frame.status === 'STREAMING') {
        result.ttftMs ??= Date.now() - started;
        result.text += frame.completion;
      } else if (frame.status === 'REASONING') result.reasoningEvents += 1;
      else if (frame.status === 'STREAMING_END') ws.close();
      else if (frame.status === 'ERROR') {
        result.error = `${frame.code}: ${frame.reason}`;
        ws.close();
      } else if (frame.message && frame.message !== 'Endpoint request timed out') {
        result.error = frame.message;
        ws.close();
      }
    };
    ws.onclose = () => resolve({ ...result, totalMs: Date.now() - started });
  });
