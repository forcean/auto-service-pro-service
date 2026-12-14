import { ServiceUnavailableException } from '@nestjs/common';
import { ConnectionStates } from 'mongoose';
import { HealthController } from 'src/routes/health/health.controller';

describe('HealthController (F-051)', () => {
  const build = (readyState: ConnectionStates, ping: jest.Mock) =>
    new HealthController({
      readyState,
      db: { admin: () => ({ command: ping }) },
    } as never);

  it('answers liveness without touching the database', () => {
    const ping = jest.fn();
    expect(build(ConnectionStates.disconnected, ping).live()).toEqual({
      status: 'ok',
    });
    expect(ping).not.toHaveBeenCalled();
  });

  it('is ready when the database answers a ping', async () => {
    const ping = jest.fn().mockResolvedValue({ ok: 1 });
    await expect(
      build(ConnectionStates.connected, ping).ready(),
    ).resolves.toEqual({ status: 'ok' });
  });

  it('is not ready (503) while disconnected', async () => {
    await expect(
      build(ConnectionStates.disconnected, jest.fn()).ready(),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('is not ready (503) when the ping fails', async () => {
    const ping = jest.fn().mockRejectedValue(new Error('timeout'));
    await expect(
      build(ConnectionStates.connected, ping).ready(),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
