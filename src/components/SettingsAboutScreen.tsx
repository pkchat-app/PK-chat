import React, { useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  ChevronRight,
  ExternalLink,
  FileText,
  Globe,
  Info,
  Scale,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { BRAND_LOGO_URL } from '../data/constants';
import { getPublicPrivacyPolicyUrl } from '../lib/appVersion';

export interface SettingsAboutScreenProps {
  onBack: () => void;
  onOpenDeleteAccount: () => void;
}

type AboutSheetId = 'terms' | 'licenses' | null;

const OPEN_SOURCE_LICENSES: Array<{ name: string; license: string; description: string }> = [
  {
    name: 'React & React DOM',
    license: 'MIT License',
    description: 'Declarative user interface runtime for web and mobile views.',
  },
  {
    name: 'Supabase JS Client',
    license: 'MIT License',
    description: 'Authentication, PostgreSQL database, Realtime channels, and Storage.',
  },
  {
    name: 'Tailwind CSS',
    license: 'MIT License',
    description: 'Utility-first styling system for the Classic Blue interface.',
  },
  {
    name: 'Lucide React',
    license: 'ISC License',
    description: 'Crisp open-source vector iconography.',
  },
  {
    name: 'Vite & Express',
    license: 'MIT License',
    description: 'Fast build tooling and lightweight HTTP API routing.',
  },
  {
    name: 'Leaflet',
    license: 'BSD-2-Clause',
    description: 'Lightweight interactive mapping library for live location and SOS maps.',
  },
  {
    name: 'OpenStreetMap contributors',
    license: 'ODbL (Open Database License)',
    description: 'Community-maintained free map tiles and geographic data.',
  },
];

export function SettingsAboutScreen({
  onBack,
  onOpenDeleteAccount,
}: SettingsAboutScreenProps) {
  const [activeSheet, setActiveSheet] = useState<AboutSheetId>(null);

  return (
    <div
      data-pk-settings-about="true"
      className="min-h-full bg-transparent text-slate-900 dark:text-[#e9edef] flex flex-col"
    >
      {/* Minimal Sticky Classic Blue Frosted Top Bar */}
      <div className="sticky top-0 z-20 bg-[#e6f2ff]/88 dark:bg-[#0b141a]/92 backdrop-blur-xl border-b border-[#93c5fd]/70 dark:border-white/10 px-3 sm:px-4 py-3 flex items-center gap-3">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to Settings"
          className="w-10 h-10 rounded-full hover:bg-sky-200/60 dark:hover:bg-white/10 flex items-center justify-center text-[#0B57D0] dark:text-[#38BDF8] shrink-0 transition-colors"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <h1 className="text-lg font-bold text-slate-900 dark:text-white tracking-tight">
          About
        </h1>
      </div>

      {/* Minimal WhatsApp-Style Frosted List */}
      <div className="w-full max-w-2xl mx-auto px-3 sm:px-5 py-6 space-y-5">
        {/* Compact App Identity Header */}
        <div className="flex flex-col items-center text-center py-2">
          <div className="w-16 h-16 aspect-square rounded-2xl overflow-hidden bg-black shadow-[0_8px_22px_rgba(11,87,208,0.22)] mb-3">
            <img
              src={BRAND_LOGO_URL}
              alt="PK CHAT"
              className="w-full h-full object-contain"
              referrerPolicy="no-referrer"
            />
          </div>
          <p className="text-base font-bold text-slate-900 dark:text-white">
            PK CHAT{' '}
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              (com.pkset.app)
            </span>
          </p>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
            Version 1.0.0 • Classic Blue
          </p>
        </div>

        {/* Clean List Rows */}
        <div className="rounded-2xl bg-white/80 dark:bg-[#111b21]/90 backdrop-blur-2xl border border-[#93c5fd]/70 dark:border-white/10 shadow-[0_10px_28px_rgba(11,87,208,0.08)] divide-y divide-sky-100/90 dark:divide-white/10 overflow-hidden">
          {/* 1. App & Version */}
          <div className="min-h-[58px] px-4 py-3 flex items-center gap-3.5">
            <span className="w-9 h-9 rounded-full bg-[#eef6ff] dark:bg-sky-950/60 text-[#0B57D0] dark:text-[#38BDF8] flex items-center justify-center shrink-0">
              <Info className="w-[18px] h-[18px]" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[14px] font-semibold text-slate-900 dark:text-white leading-tight">
                PK CHAT (com.pkset.app)
              </p>
              <p className="text-[12px] text-slate-600 dark:text-slate-400 mt-0.5">
                Version 1.0.0 • Classic Blue
              </p>
            </div>
          </div>

          {/* 2. Privacy Policy */}
          <a
            href={getPublicPrivacyPolicyUrl()}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[58px] px-4 py-3 flex items-center gap-3.5 hover:bg-sky-50/85 dark:hover:bg-white/5 transition-colors"
          >
            <span className="w-9 h-9 rounded-full bg-[#eef6ff] dark:bg-sky-950/60 text-[#0B57D0] dark:text-[#38BDF8] flex items-center justify-center shrink-0">
              <ShieldCheck className="w-[18px] h-[18px]" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[14px] font-semibold text-slate-900 dark:text-white leading-tight">
                Privacy Policy
              </p>
              <p className="text-[12px] text-slate-600 dark:text-slate-400 mt-0.5">
                How your data and privacy are protected
              </p>
            </div>
            <ExternalLink className="w-4 h-4 text-slate-400 shrink-0" />
          </a>

          {/* 4. Terms of Service */}
          <button
            type="button"
            onClick={() => setActiveSheet('terms')}
            className="w-full min-h-[58px] px-4 py-3 flex items-center gap-3.5 text-left hover:bg-sky-50/85 dark:hover:bg-white/5 transition-colors"
          >
            <span className="w-9 h-9 rounded-full bg-[#eef6ff] dark:bg-sky-950/60 text-[#0B57D0] dark:text-[#38BDF8] flex items-center justify-center shrink-0">
              <FileText className="w-[18px] h-[18px]" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[14px] font-semibold text-slate-900 dark:text-white leading-tight">
                Terms of Service
              </p>
              <p className="text-[12px] text-slate-600 dark:text-slate-400 mt-0.5">
                Terms governing your use of PK CHAT
              </p>
            </div>
            <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
          </button>

          {/* 5. Our Story */}
          <a
            href="story.html"
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[58px] px-4 py-3 flex items-center gap-3.5 hover:bg-sky-50/85 dark:hover:bg-white/5 transition-colors"
          >
            <span className="w-9 h-9 rounded-full bg-[#eef6ff] dark:bg-sky-950/60 text-[#0B57D0] dark:text-[#38BDF8] flex items-center justify-center shrink-0">
              <BookOpen className="w-[18px] h-[18px]" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[14px] font-semibold text-slate-900 dark:text-white leading-tight">
                Our Story
              </p>
              <p className="text-[12px] text-slate-600 dark:text-slate-400 mt-0.5">
                The vision behind PK CHAT
              </p>
            </div>
            <ExternalLink className="w-4 h-4 text-slate-400 shrink-0" />
          </a>

          {/* 6. Official Website */}
          <a
            href="index.html"
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[58px] px-4 py-3 flex items-center gap-3.5 hover:bg-sky-50/85 dark:hover:bg-white/5 transition-colors"
          >
            <span className="w-9 h-9 rounded-full bg-[#eef6ff] dark:bg-sky-950/60 text-[#0B57D0] dark:text-[#38BDF8] flex items-center justify-center shrink-0">
              <Globe className="w-[18px] h-[18px]" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[14px] font-semibold text-slate-900 dark:text-white leading-tight">
                Official Website
              </p>
              <p className="text-[12px] text-slate-600 dark:text-slate-400 mt-0.5">
                Visit PK CHAT home page
              </p>
            </div>
            <ExternalLink className="w-4 h-4 text-slate-400 shrink-0" />
          </a>

          {/* 7. Delete Account */}
          <button
            type="button"
            onClick={onOpenDeleteAccount}
            className="w-full min-h-[58px] px-4 py-3 flex items-center gap-3.5 text-left hover:bg-rose-50/85 dark:hover:bg-rose-950/25 transition-colors"
          >
            <span className="w-9 h-9 rounded-full bg-rose-100 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
              <Trash2 className="w-[18px] h-[18px]" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[14px] font-semibold text-rose-600 dark:text-rose-400 leading-tight">
                Delete Account
              </p>
              <p className="text-[12px] text-slate-600 dark:text-slate-400 mt-0.5">
                Permanently remove your account and data
              </p>
            </div>
            <ChevronRight className="w-4 h-4 text-rose-400 shrink-0" />
          </button>

          {/* 8. Licenses */}
          <button
            type="button"
            onClick={() => setActiveSheet('licenses')}
            className="w-full min-h-[58px] px-4 py-3 flex items-center gap-3.5 text-left hover:bg-sky-50/85 dark:hover:bg-white/5 transition-colors"
          >
            <span className="w-9 h-9 rounded-full bg-[#eef6ff] dark:bg-sky-950/60 text-[#0B57D0] dark:text-[#38BDF8] flex items-center justify-center shrink-0">
              <Scale className="w-[18px] h-[18px]" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[14px] font-semibold text-slate-900 dark:text-white leading-tight">
                Licenses
              </p>
              <p className="text-[12px] text-slate-600 dark:text-slate-400 mt-0.5">
                Open-source software notices
              </p>
            </div>
            <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
          </button>
        </div>

        <p
          translate="no"
          className="pt-2 pb-1 text-center text-xs font-semibold tracking-wide text-slate-500 dark:text-slate-400"
        >
          — PRASANTH KERANSIYA
        </p>
      </div>

      {/* Terms of Service Modal */}
      {activeSheet === 'terms' && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="pk-terms-title"
          className="fixed inset-0 z-[95] bg-slate-950/55 backdrop-blur-md flex items-center justify-center p-4"
        >
          <div className="w-full max-w-lg max-h-[82dvh] flex flex-col rounded-3xl bg-[#eef8ff]/96 dark:bg-slate-900/95 backdrop-blur-2xl border border-[#93c5fd]/80 dark:border-sky-500/30 shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-sky-200/70 dark:border-slate-800 flex items-center justify-between gap-3">
              <h2 id="pk-terms-title" className="text-base font-bold text-slate-900 dark:text-white">
                Terms of Service
              </h2>
              <button
                type="button"
                onClick={() => setActiveSheet(null)}
                aria-label="Close Terms of Service"
                className="w-8 h-8 rounded-full hover:bg-sky-100 dark:hover:bg-slate-800 flex items-center justify-center text-slate-600 dark:text-slate-300"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-3.5 text-xs leading-relaxed text-slate-700 dark:text-slate-300">
              <p>
                By using PK CHAT (<span className="font-semibold">com.pkset.app</span>), you agree to use the service lawfully, respectfully, and only with an account registered to your own email, phone number, and live verified identity.
              </p>
              <p>
                You remain responsible for the messages, media, and calls you send. Harassment, impersonation, spam, and explicit or unlawful content are strictly prohibited and may result in account suspension.
              </p>
              <p>
                PK CHAT operates on Supabase cloud infrastructure and local device storage to provide reliable messaging, calls, and translation. You may leave the service and delete your account at any time from Settings &rarr; About &rarr; Delete Account.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Open-Source Licenses Modal */}
      {activeSheet === 'licenses' && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="pk-licenses-title"
          className="fixed inset-0 z-[95] bg-slate-950/55 backdrop-blur-md flex items-center justify-center p-4"
        >
          <div className="w-full max-w-lg max-h-[82dvh] flex flex-col rounded-3xl bg-[#eef8ff]/96 dark:bg-slate-900/95 backdrop-blur-2xl border border-[#93c5fd]/80 dark:border-sky-500/30 shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-sky-200/70 dark:border-slate-800 flex items-center justify-between gap-3">
              <h2 id="pk-licenses-title" className="text-base font-bold text-slate-900 dark:text-white">
                Open-Source Licenses
              </h2>
              <button
                type="button"
                onClick={() => setActiveSheet(null)}
                aria-label="Close Open-Source Licenses"
                className="w-8 h-8 rounded-full hover:bg-sky-100 dark:hover:bg-slate-800 flex items-center justify-center text-slate-600 dark:text-slate-300"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto divide-y divide-sky-100 dark:divide-slate-800">
              {OPEN_SOURCE_LICENSES.map((pkg) => (
                <div key={pkg.name} className="py-3 first:pt-0 last:pb-0">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-bold text-slate-900 dark:text-white">{pkg.name}</p>
                    <span className="text-[11px] font-semibold text-[#0B57D0] dark:text-[#38BDF8]">
                      {pkg.license}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                    {pkg.description}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
