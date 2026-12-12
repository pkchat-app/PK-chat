import React from 'react';
import { CheckCircle2, Clock, ExternalLink, MapPin, Navigation, Phone, PhoneCall, Siren, X } from 'lucide-react';
import { usePkChat } from '../context/PkChatContext';
import {
  SOS_URGENT_PROTECTION_MESSAGE,
  buildTelHref,
  formatSosTimestamp,
} from '../lib/sosEmergencyEngine';
import { PkOsmMap, buildGoogleMapsUrl } from './PkOsmMap';

export function EmergencySosIncomingOverlay() {
  const {
    incomingSosSiren,
    acknowledgeOnTheWaySosSiren,
    acknowledgeSosEmergencyMessage,
    dismissIncomingSosSiren,
    setActiveChat,
    setActiveScreen,
  } = usePkChat();

  if (!incomingSosSiren) return null;

  const hasCoords =
    typeof incomingSosSiren.latitude === 'number' &&
    typeof incomingSosSiren.longitude === 'number';
  const latStr = hasCoords ? incomingSosSiren.latitude!.toFixed(5) : '';
  const lngStr = hasCoords ? incomingSosSiren.longitude!.toFixed(5) : '';
  const mapUrl = hasCoords
    ? buildGoogleMapsUrl(incomingSosSiren.latitude!, incomingSosSiren.longitude!)
    : incomingSosSiren.liveTrackingUrl || null;
  const telHref = buildTelHref(incomingSosSiren.senderPhone);
  const exactTimestamp = formatSosTimestamp(
    incomingSosSiren.timestampIso || incomingSosSiren.createdAtMs
  );

  const handleOpenSosMessageAndStopAlarm = () => {
    void acknowledgeSosEmergencyMessage({
      alertId: incomingSosSiren.alertId,
      senderUid: incomingSosSiren.senderUid,
      chatId: incomingSosSiren.chatId,
      action: 'opened_message',
    });
    if (incomingSosSiren.chatId) {
      setActiveChat(incomingSosSiren.chatId, 'direct');
      setActiveScreen('individual_chat');
    } else {
      setActiveScreen('chat_list');
    }
  };

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-label="Urgent Emergency SOS Alert"
      className="fixed inset-x-0 bottom-0 z-[85] p-3 sm:p-5 flex justify-center pointer-events-none pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))]"
    >
      <div className="pointer-events-auto w-full max-w-lg rounded-3xl border-2 border-red-400 bg-gradient-to-b from-[#18070b]/98 via-[#0f172a]/98 to-[#090d16]/98 text-white shadow-[0_0_45px_rgba(239,68,68,0.65)] backdrop-blur-2xl overflow-hidden animate-in slide-in-from-bottom-4 duration-200">
        {/* Urgent SOS Header */}
        <div className="px-4 py-3 bg-gradient-to-r from-red-600 via-rose-600 to-red-700 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-10 h-10 rounded-full bg-white/20 flex items-center justify-center animate-pulse shrink-0">
              <Siren className="w-5 h-5 text-white" />
            </span>
            <div className="min-w-0">
              <p className="text-[11px] font-extrabold uppercase tracking-wider text-red-100 truncate">
                URGENT SOS EMERGENCY · DND BYPASSED
              </p>
              <p className="text-sm sm:text-base font-bold text-white truncate">
                {incomingSosSiren.senderName}
              </p>
            </div>
          </div>
          <span className="px-2.5 py-1 rounded-full bg-black/30 border border-white/25 text-[10px] font-bold uppercase tracking-wide shrink-0">
            {incomingSosSiren.relayStep ? `RELAY #${incomingSosSiren.relayStep}` : 'LIVE SOS'}
          </span>
        </div>

        <div className="p-4 space-y-3">
          {/* Mandatory Urgent Protection Message */}
          <div className="rounded-2xl bg-rose-500/20 border border-rose-400/50 px-3.5 py-2.5">
            <p className="text-sm sm:text-[15px] font-extrabold text-white leading-snug">
              {incomingSosSiren.urgentMessage || SOS_URGENT_PROTECTION_MESSAGE}
            </p>
            <p className="mt-1 text-[11px] text-rose-100/90 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 shrink-0" />
              <span className="tabular-nums">{exactTimestamp}</span>
            </p>
          </div>

          {/* Real Phone Number + Direct Tap-to-Call Fallback (Works even if data drops) */}
          <div className="rounded-2xl bg-white/10 border border-white/15 p-3 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <Phone className="w-4 h-4 text-sky-300 shrink-0" />
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-sky-200">
                  Direct Cellular Phone (Offline Fallback)
                </p>
                <p className="font-mono text-sm font-bold text-white truncate">
                  {incomingSosSiren.senderPhone || 'Number unavailable — open chat'}
                </p>
              </div>
            </div>
            {telHref ? (
              <a
                href={telHref}
                onClick={() => {
                  void acknowledgeSosEmergencyMessage({
                    alertId: incomingSosSiren.alertId,
                    senderUid: incomingSosSiren.senderUid,
                    chatId: incomingSosSiren.chatId,
                    action: 'direct_call',
                  });
                }}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5 shrink-0 transition-colors shadow-sm"
              >
                <PhoneCall className="w-4 h-4 shrink-0" />
                <span>Call Now</span>
              </a>
            ) : (
              <button
                type="button"
                onClick={() => {
                  dismissIncomingSosSiren();
                  setActiveScreen('audio_call');
                }}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5 shrink-0 transition-colors"
              >
                <PhoneCall className="w-4 h-4 shrink-0" />
                <span>Call Back</span>
              </button>
            )}
          </div>

          {/* Live GPS Coordinates + Free OpenStreetMap Pin + Open in Google Maps */}
          <div className="rounded-2xl bg-white/10 border border-white/15 p-3 space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2.5 min-w-0">
                <MapPin className="w-4 h-4 text-sky-300 shrink-0 mt-0.5" />
                <div className="min-w-0 text-xs">
                  <p className="font-semibold text-sky-100">Live GPS Location</p>
                  {hasCoords ? (
                    <p className="font-mono text-sm font-bold text-white mt-0.5">
                      {latStr}, {lngStr}
                      {typeof incomingSosSiren.accuracyMeters === 'number' && (
                        <span className="text-xs font-normal text-sky-200 ml-1.5">
                          (±{incomingSosSiren.accuracyMeters}m)
                        </span>
                      )}
                    </p>
                  ) : (
                    <p className="text-amber-200 mt-0.5">
                      GPS fix pending — tap Call Now or Open SOS Chat.
                    </p>
                  )}
                </div>
              </div>
              {mapUrl && (
                <a
                  href={mapUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[40px] px-3 py-1.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-bold inline-flex items-center gap-1 shrink-0 transition-colors"
                >
                  <span>Open in Google Maps</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>
            {hasCoords && (
              <PkOsmMap
                lat={incomingSosSiren.latitude!}
                lng={incomingSosSiren.longitude!}
                accuracyMeters={incomingSosSiren.accuracyMeters}
                mode="sos"
                heightClass="h-32"
                interactive={false}
              />
            )}
          </div>

          <p className="text-[11px] text-slate-300 px-1 leading-snug">
            Opening this SOS message stops the emergency alarm immediately and confirms receipt to{' '}
            {incomingSosSiren.senderName}.
          </p>

          {/* Mobile-First 48px Touch Action Buttons */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
            <button
              type="button"
              onClick={handleOpenSosMessageAndStopAlarm}
              className="min-h-[48px] px-3.5 py-2.5 rounded-2xl bg-gradient-to-r from-[#38bdf8] to-[#0284c7] hover:from-[#7dd3fc] hover:to-[#0369a1] text-white font-extrabold text-xs sm:text-sm flex items-center justify-center gap-1.5 shadow-lg transition-all border border-white/30"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>Open &amp; Stop Alarm</span>
            </button>
            <button
              type="button"
              onClick={() => void acknowledgeOnTheWaySosSiren()}
              className="min-h-[48px] px-3.5 py-2.5 rounded-2xl bg-[#0369a1] hover:bg-[#075985] text-white font-bold text-xs sm:text-sm flex items-center justify-center gap-1.5 transition-colors border border-sky-300/35"
            >
              <Navigation className="w-4 h-4 shrink-0" />
              <span>I Am On The Way</span>
            </button>
            <button
              type="button"
              onClick={dismissIncomingSosSiren}
              className="min-h-[48px] px-3.5 py-2.5 rounded-2xl bg-white/15 hover:bg-white/25 border border-white/25 text-white font-bold text-xs sm:text-sm flex items-center justify-center gap-1.5 transition-colors"
            >
              <X className="w-4 h-4 shrink-0" />
              <span>Stop &amp; Close</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
