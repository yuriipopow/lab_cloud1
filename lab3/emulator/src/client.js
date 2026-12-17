// HTTP-клієнт приймача. fetch у Node повторно використовує з'єднання (keep-alive),
// тому TLS-рукостискання не виконується для кожного вимірювання.

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class HttpError extends Error {
  constructor(status, body) {
    super(`HTTP ${status}: ${body.slice(0, 200)}`);
    this.status = status;
  }
}

function createClient({ apiUrl, apiKey, timeoutMs = 5000, maxRetries = 2, onRetry = () => {} }) {
  async function request(url, options) {
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
        const text = await res.text(); // тіло треба дочитати, інакше з'єднання не звільниться
        if (!res.ok) throw new HttpError(res.status, text);
        return text;
      } catch (err) {
        // Повторюємо лише тимчасові збої. 4xx (крім 429) повтор не виправить.
        // Повтор безпечний: те саме вимірювання має ті самі sensor_id + measured_at,
        // тож обробник не створить дубля.
        const temporary = !(err instanceof HttpError) || err.status === 429 || err.status >= 500;
        if (!temporary || attempt >= maxRetries) throw err;
        onRetry();
        await sleep(200 * 2 ** attempt);
      }
    }
  }

  const post = async (path, body) =>
    JSON.parse(await request(`${apiUrl}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': apiKey },
      body: JSON.stringify(body),
    }));

  return {
    sendMeasurement: (message) => post('/measurements', message),
    requestUpload: (body) => post('/uploads', body),
    // Підписаний URL сам є дозволом, тому x-api-key у сховище не надсилається
    uploadImage: (url, headers, image) => request(url, { method: 'PUT', headers, body: image }),
  };
}

module.exports = { createClient, HttpError };
