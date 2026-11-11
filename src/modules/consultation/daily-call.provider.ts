import { Injectable } from '@nestjs/common';

import { AppConfigService } from '../../common/config/configuration';
import { AppException } from '../../common/errors/app-exception';

const DAILY_API = 'https://api.daily.co/v1';
const ROOM_LIFETIME_SECONDS = 4 * 60 * 60;
const TOKEN_LIFETIME_SECONDS = 15 * 60;

export interface DailyJoinCredentials {
  roomUrl: string;
  token: string;
  expiresAt: string;
}

interface DailyRoomResponse {
  url?: string;
}

interface DailyMeetingTokenResponse {
  token?: string;
}

/** Server-only Daily REST client. The API key is never returned to callers. */
@Injectable()
export class DailyCallProvider {
  constructor(private readonly config: AppConfigService) {}

  async issueJoinCredentials(
    roomName: string,
    participantId: string,
    participantName: string,
  ): Promise<DailyJoinCredentials> {
    const key = this.requireApiKey();
    const roomUrl = await this.ensurePrivateRoom(key, roomName);
    const expiresAt = Math.floor(Date.now() / 1000) + TOKEN_LIFETIME_SECONDS;

    const response = await fetch(`${DAILY_API}/meeting-tokens`, {
      method: 'POST',
      headers: this.headers(key),
      signal: AbortSignal.timeout(10_000),
      body: JSON.stringify({
        properties: {
          room_name: roomName,
          user_id: participantId,
          user_name: participantName,
          is_owner: false,
          exp: expiresAt,
          eject_at_token_exp: false,
        },
      }),
    }).catch(() => null);

    if (!response?.ok) throw this.unavailable();
    const payload = (await response.json().catch(() => null)) as DailyMeetingTokenResponse | null;
    if (typeof payload?.token !== 'string' || payload.token.length === 0) throw this.unavailable();

    return { roomUrl, token: payload.token, expiresAt: new Date(expiresAt * 1000).toISOString() };
  }

  private async ensurePrivateRoom(key: string, roomName: string): Promise<string> {
    const existing = await this.getRoom(key, roomName);
    if (existing) return existing;

    const expiresAt = Math.floor(Date.now() / 1000) + ROOM_LIFETIME_SECONDS;
    const response = await fetch(`${DAILY_API}/rooms`, {
      method: 'POST',
      headers: this.headers(key),
      signal: AbortSignal.timeout(10_000),
      body: JSON.stringify({
        name: roomName,
        privacy: 'private',
        properties: {
          exp: expiresAt,
          eject_at_room_exp: true,
          max_participants: 2,
          enable_chat: false,
          enable_screenshare: false,
        },
      }),
    }).catch(() => null);

    if (response?.ok) {
      const payload = (await response.json().catch(() => null)) as DailyRoomResponse | null;
      if (typeof payload?.url === 'string') return payload.url;
    }

    // A concurrent request may have created the room between our GET and POST.
    const racedRoom = await this.getRoom(key, roomName);
    if (racedRoom) return racedRoom;
    throw this.unavailable();
  }

  private async getRoom(key: string, roomName: string): Promise<string | null> {
    const response = await fetch(`${DAILY_API}/rooms/${encodeURIComponent(roomName)}`, {
      headers: this.headers(key),
      signal: AbortSignal.timeout(10_000),
    }).catch(() => null);

    if (response?.status === 404) return null;
    if (!response?.ok) throw this.unavailable();
    const payload = (await response.json().catch(() => null)) as DailyRoomResponse | null;
    if (typeof payload?.url !== 'string') throw this.unavailable();
    return payload.url;
  }

  private requireApiKey(): string {
    const key = this.config.dailyApiKey;
    if (!key) {
      throw new AppException('DAILY_NOT_CONFIGURED', 'Video calls are not configured on this server yet.', 503);
    }
    return key;
  }

  private headers(key: string): Record<string, string> {
    return {
      Authorization: `Bearer ${key}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    };
  }

  private unavailable(): AppException {
    return new AppException('DAILY_UNAVAILABLE', 'The video service is temporarily unavailable. Please try again.', 503);
  }
}
