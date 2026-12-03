export async function api(url, data) {
  const raw = data instanceof FormData;
  const response = await fetch('/api' + url, data === undefined ? undefined : {
    method: 'POST',
    headers: raw ? undefined : {'Content-Type': 'application/json'},
    body: raw ? data : JSON.stringify(data),
  });
  const payload = await response.json();
  if (!response.ok) {
    const error = new Error(typeof payload.detail === 'string' ? payload.detail : 'Проверьте заполнение полей.');
    error.status = response.status;
    throw error;
  }
  return payload;
}
