import { getSupabaseClient } from './supabaseClient';
import {
  type CallParticipantRecord,
  fetchCallParticipantsFromSupabase,
  subscribeCallParticipantsFromSupabase,
  updateCallParticipantStateInSupabase,
  upsertCallParticipantToSupabase,
} from './supabaseRealtime';
import { SERVICE_ENDPOINT_PATHS } from './serviceEndpoints';

export interface GroupCallRoomTokenResponse {
  mode: 'livekit_sfu' | 'webrtc_mesh_turn';
  configured: boolean;
  url?: string;
  token?: string;
  roomName: string;
  identity: string;
  displayName?: string;
  callType: 'audio' | 'video';
  expiresAt?: string;
  iceServers: RTCIceServer[];
  hasTurnRelay: boolean;
  note?: string;
}

function resolveApiUrl(path: string): string {
  const base = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');
  return base ? `${base}${path}` : path;
}

/**
 * Requests a short-lived LiveKit SFU access token (or dynamic STUN/TURN fallback config)
 * for a group audio/video call using the active Supabase Bearer session.
 */
export async function requestGroupCallRoomToken(params: {
  callId: string;
  roomName?: string;
  displayName?: string;
  callType: 'audio' | 'video';
}): Promise<GroupCallRoomTokenResponse> {
  const client = getSupabaseClient();
  const { data } = await client.auth.getSession();
  const accessToken = data?.session?.access_token;
  if (!accessToken) {
    throw new Error('Sign in is required before joining a group call.');
  }

  const endpoint = resolveApiUrl(SERVICE_ENDPOINT_PATHS.callsRoomToken);
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      callId: params.callId,
      roomName: params.roomName || `pk_group_${params.callId}`,
      displayName: params.displayName || 'PK Chat User',
      callType: params.callType,
    }),
  });

  if (!res.ok) {
    let errText = `Room token request failed (${res.status})`;
    try {
      const parsed = (await res.json()) as { error?: string };
      if (parsed?.error) errText = parsed.error;
    } catch {
      // ignore non-JSON body
    }
    throw new Error(errText);
  }

  return (await res.json()) as GroupCallRoomTokenResponse;
}

/**
 * Joins a group call in `public.call_participants`, requests the room SFU/TURN token,
 * and subscribes to live participant roster updates.
 */
export async function joinGroupCallRoom(params: {
  callId: string;
  userId: string;
  displayName: string;
  role: 'host' | 'participant';
  callType: 'audio' | 'video';
  isMuted?: boolean;
  onParticipantsChange: (participants: CallParticipantRecord[]) => void;
}): Promise<{
  room: GroupCallRoomTokenResponse;
  participantResult: { ok: boolean; error?: string };
  leave: () => Promise<void>;
}> {
  const room = await requestGroupCallRoomToken({
    callId: params.callId,
    roomName: `pk_group_${params.callId}`,
    displayName: params.displayName,
    callType: params.callType,
  });

  const participantResult = await upsertCallParticipantToSupabase({
    callId: params.callId,
    userId: params.userId,
    displayName: params.displayName,
    role: params.role,
    status: 'joined',
    isMuted: Boolean(params.isMuted),
    isVideoEnabled: params.callType === 'video',
    roomName: room.roomName,
    joinedAt: new Date().toISOString(),
  });

  const unsub = subscribeCallParticipantsFromSupabase(
    params.callId,
    params.onParticipantsChange
  );

  const leave = async () => {
    unsub();
    await updateCallParticipantStateInSupabase({
      callId: params.callId,
      userId: params.userId,
      status: 'left',
      leftAt: new Date().toISOString(),
    });
  };

  return { room, participantResult, leave };
}

export {
  fetchCallParticipantsFromSupabase,
  subscribeCallParticipantsFromSupabase,
  updateCallParticipantStateInSupabase,
  upsertCallParticipantToSupabase,
};
