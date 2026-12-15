import { createApp } from './app';

const port = Number(process.env.PORT ?? 4000);
const app = createApp();

app.listen(port, '0.0.0.0', () => {
  console.log(
    `[cane-backend] listening on http://0.0.0.0:${port} upstream=${process.env.UPSTREAM_ADAPTER === 'real' ? 'real' : 'mock'}`,
  );
});
