import crypto from 'node:crypto';
import {
  isAuthenticOfficialBulletin,
  isSafeOfficialGovHref,
  isVerifiedOfficialDisasterAgency,
} from './securityShield';

export type OfficialBulletinHazardType =
  | 'earthquake'
  | 'tsunami'
  | 'flood'
  | 'severe_weather'
  | 'cyclone'
  | 'landslide'
  | 'wildfire'
  | 'virus_outbreak'
  | 'medical_emergency'
  | 'health_alert'
  | 'nasa_alert'
  | 'government_emergency';

export interface IngestedOfficialBulletin {
  alertId: string;
  hazardType: OfficialBulletinHazardType;
  title: string;
  officialSource: string;
  sourceUrl: string;
  location: string;
  country?: string;
  regionCode?: string;
  latitude?: number;
  longitude?: number;
  expiresAt?: string;
  shelterAdvice?: string;
  evacuationInstructions?: string;
  severity: 'advisory' | 'watch' | 'warning' | 'extreme';
  issuedAt: string;
  status: 'active' | 'monitoring' | 'resolved';
}

export const OFFICIAL_GLOBAL_SOURCES_LIST: readonly string[] = [
  'Department of Meteorology (Sri Lanka) — meteo.gov.lk',
  'Disaster Management Centre (Sri Lanka) — dmc.gov.lk',
  'GDACS Global Disaster Alert & Coordination System (UN/EC)',
  'USGS Earthquake Hazards Program',
  'NOAA National Weather Service (CAP)',
  'NOAA Space Weather Prediction Center (SWPC)',
  'NASA EONET Earth Observatory',
  'NASA DONKI Space Weather Notifications',
  'MeteoAlarm EUMETNET (European Official National Weather Services)',
  'NDMA SACHET / India Meteorological Department (IMD) — sachet.ndma.gov.in',
  'BMKG Indonesia',
  'WHO Disease Outbreak News',
  'ECDC Public Health Alerts',
  'UN OCHA / ReliefWeb Official Disasters (Worldwide Countries)',
  'UK Met Office Official Warnings',
  'Japan Meteorological Agency (JMA)',
  'World Meteorological Organization (WMO) Live Conditions',
];

const OFFICIAL_UA = 'PK-CHAT-OfficialBulletinMonitor/2.0 (verified-government-cap)';
const MAX_BULLETIN_AGE_MS = 72 * 60 * 60 * 1000;

const SRI_LANKA_DISTRICTS = [
  'Colombo',
  'Gampaha',
  'Kalutara',
  'Kandy',
  'Matale',
  'Nuwara Eliya',
  'Galle',
  'Matara',
  'Hambantota',
  'Jaffna',
  'Kilinochchi',
  'Mannar',
  'Vavuniya',
  'Mullaitivu',
  'Batticaloa',
  'Ampara',
  'Trincomalee',
  'Kurunegala',
  'Puttalam',
  'Anuradhapura',
  'Polonnaruwa',
  'Badulla',
  'Monaragala',
  'Ratnapura',
  'Kegalle',
];

export function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractXmlTag(block: string, tagName: string): string {
  const escaped = tagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, 'i');
  const m = block.match(regex);
  return m ? decodeXmlEntities(m[1]) : '';
}

export function extractXmlAttr(block: string, tagName: string, attrName: string): string {
  const escapedTag = tagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const escapedAttr = attrName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`<${escapedTag}[^>]*\\s${escapedAttr}=["']([^"']+)["'][^>]*>`, 'i');
  const m = block.match(regex);
  return m ? decodeXmlEntities(m[1]) : '';
}

export function classifyOfficialHazardType(text: string): OfficialBulletinHazardType {
  const lower = text.toLowerCase();
  if (/\b(solar\s*storm|solar\s*flare|geomagnetic|coronal\s*mass\s*ejection|cme\b|space\s*weather|radiation\s*storm|radio\s*blackout|proton\s*event)\b/.test(lower)) {
    return 'nasa_alert';
  }
  if (/\b(tsunami|tidal\s*wave)\b/.test(lower)) return 'tsunami';
  if (/\b(earthquake|seismic|tremor|quake|gempa)\b/.test(lower)) return 'earthquake';
  if (/\b(cyclone|hurricane|typhoon|tropical\s*storm|depression)\b/.test(lower)) return 'cyclone';
  if (/\b(landslide|mudslide|earth\s*slip|slope)\b/.test(lower)) return 'landslide';
  if (/\b(flood|inundation|river\s*level|flash\s*flood|overflow)\b/.test(lower)) return 'flood';
  if (/\b(wildfire|bushfire|forest\s*fire)\b/.test(lower)) return 'wildfire';
  if (/\b(virus|covid|corona|ebola|marburg|mpox|dengue|influenza|nipah|cholera|outbreak)\b/.test(lower)) {
    return 'virus_outbreak';
  }
  if (/\b(medical|health|epidemic|hospital|ministry\s*of\s*health)\b/.test(lower)) {
    return 'medical_emergency';
  }
  return 'severe_weather';
}

function sha1Short(input: string): string {
  return crypto.createHash('sha1').update(input).digest('hex').slice(0, 16);
}

/**
 * Fetches verified official government disaster & weather bulletins in parallel
 * from Sri Lanka (meteo.gov.lk, dmc.gov.lk) and international official national CAP/RSS/JSON feeds.
 * Strictly blocks all social media, blogs, unverified news, and dummy/placeholder entries.
 */
export async function fetchAllOfficialGovernmentFeeds(): Promise<{
  bulletins: IngestedOfficialBulletin[];
  feedErrors: string[];
}> {
  const bulletins: IngestedOfficialBulletin[] = [];
  const feedErrors: string[] = [];

  const pushIfAuthentic = (item: IngestedOfficialBulletin) => {
    const check = isAuthenticOfficialBulletin({
      title: item.title,
      description: item.evacuationInstructions || item.shelterAdvice || '',
      officialSource: item.officialSource,
      sourceUrl: item.sourceUrl,
    });
    if (check.authentic) {
      bulletins.push(item);
    }
  };

  const tasks: Array<Promise<void>> = [
    // 1. Sri Lanka Department of Meteorology (meteo.gov.lk)
    (async () => {
      try {
        const res = await fetch(
          'https://meteo.gov.lk/index.php?option=com_content&view=category&id=11&format=feed&type=rss',
          {
            headers: { 'User-Agent': OFFICIAL_UA, Accept: 'application/rss+xml, application/xml, text/xml' },
            signal: AbortSignal.timeout(4500),
          }
        );
        if (!res.ok) {
          feedErrors.push(`meteo.gov.lk HTTP ${res.status}`);
          return;
        }
        const xml = await res.text();
        const items = xml.match(/<item\b[\s\S]*?<\/item>/gi) || [];
        for (const item of items.slice(0, 8)) {
          const title = extractXmlTag(item, 'title');
          const description = extractXmlTag(item, 'description');
          const link = extractXmlTag(item, 'link') || 'https://meteo.gov.lk/';
          const pubDate = extractXmlTag(item, 'pubDate');
          const issuedMs = pubDate ? Date.parse(pubDate) : Date.now();
          if (!title || (Number.isFinite(issuedMs) && Date.now() - issuedMs > MAX_BULLETIN_AGE_MS)) {
            continue;
          }
          const combinedText = `${title} ${description}`;
          if (
            !/\b(warning|advisory|red|amber|orange|cyclone|heavy\s*rain|strong\s*wind|lightning|thunder|rough\s*sea|flood|storm|heat|tsunami)\b/i.test(
              combinedText
            )
          ) {
            continue;
          }
          const matchedDistricts = SRI_LANKA_DISTRICTS.filter((d) =>
            new RegExp(`\\b${d}\\b`, 'i').test(combinedText)
          );
          const locationLabel =
            matchedDistricts.length > 0
              ? `${matchedDistricts.slice(0, 5).join(', ')} — Sri Lanka`
              : 'Sri Lanka (Islandwide Official Bulletin)';
          const isExtreme = /\b(red\s*alert|red\s*warning|extreme|severe\s*cyclone|tsunami)\b/i.test(combinedText);
          const isWarning = isExtreme || /\b(warning|amber|orange|strong\s*wind|heavy\s*rain)\b/i.test(combinedText);
          const safeIssued = Number.isFinite(issuedMs) ? issuedMs : Date.now();

          pushIfAuthentic({
            alertId: `lk_meteo_${sha1Short(`${title}:${pubDate}`)}`,
            hazardType: classifyOfficialHazardType(combinedText),
            title,
            officialSource: 'Department of Meteorology (Sri Lanka)',
            sourceUrl: isSafeOfficialGovHref(link) ? link : 'https://meteo.gov.lk/',
            location: locationLabel,
            country: 'Sri Lanka',
            regionCode: 'LK',
            latitude: 7.8731,
            longitude: 80.7718,
            shelterAdvice: description || title,
            severity: isExtreme ? 'extreme' : isWarning ? 'warning' : 'advisory',
            issuedAt: new Date(safeIssued).toISOString(),
            expiresAt: new Date(safeIssued + 24 * 60 * 60 * 1000).toISOString(),
            status: 'active',
          });
        }
      } catch (err) {
        feedErrors.push(`meteo.gov.lk unavailable: ${err instanceof Error ? err.message : 'network error'}`);
      }
    })(),

    // 2. Sri Lanka Disaster Management Centre (dmc.gov.lk — RSS primary + Situation Reports HTML fallback)
    (async () => {
      try {
        const dmcUrls = [
          {
            url: 'https://www.dmc.gov.lk/index.php?format=feed&type=rss',
            kind: 'rss' as const,
            accept: 'application/rss+xml, application/xml, text/xml, */*',
          },
          {
            url: 'https://www.dmc.gov.lk/index.php?option=com_dmcreports&view=reports&Itemid=273&lang=en',
            kind: 'html' as const,
            accept: 'text/html, application/xhtml+xml, */*',
          },
        ];

        let dmcReached = false;
        let lastStatus = 0;

        for (const candidate of dmcUrls) {
          let res: Response;
          try {
            res = await fetch(candidate.url, {
              headers: { 'User-Agent': OFFICIAL_UA, Accept: candidate.accept },
              signal: AbortSignal.timeout(6500),
            });
          } catch {
            continue;
          }
          lastStatus = res.status;
          if (!res.ok) continue;
          dmcReached = true;

          const bodyText = await res.text();
          if (candidate.kind === 'rss') {
            const items = bodyText.match(/<item\b[\s\S]*?<\/item>/gi) || [];
            let pushedFromRss = 0;
            for (const item of items.slice(0, 8)) {
              const title = extractXmlTag(item, 'title');
              const description = extractXmlTag(item, 'description');
              const link = extractXmlTag(item, 'link') || 'https://www.dmc.gov.lk/';
              const pubDate = extractXmlTag(item, 'pubDate');
              const issuedMs = pubDate ? Date.parse(pubDate) : Date.now();
              if (!title || (Number.isFinite(issuedMs) && Date.now() - issuedMs > MAX_BULLETIN_AGE_MS)) {
                continue;
              }
              const combinedText = `${title} ${description}`;
              if (
                !/\b(warning|alert|landslide|flood|evacuat|cyclone|tsunami|red|amber|river|reservoir|spill|disaster)\b/i.test(
                  combinedText
                )
              ) {
                continue;
              }
              const matchedDistricts = SRI_LANKA_DISTRICTS.filter((d) =>
                new RegExp(`\\b${d}\\b`, 'i').test(combinedText)
              );
              const locationLabel =
                matchedDistricts.length > 0
                  ? `${matchedDistricts.slice(0, 5).join(', ')} — Sri Lanka`
                  : 'Sri Lanka — Disaster Management Centre Advisory Zone';
              const isExtreme = /\b(level\s*3|red\s*alert|evacuat|tsunami|major\s*flood)\b/i.test(combinedText);
              const safeIssued = Number.isFinite(issuedMs) ? issuedMs : Date.now();

              pushIfAuthentic({
                alertId: `lk_dmc_${sha1Short(`${title}:${pubDate}`)}`,
                hazardType: classifyOfficialHazardType(combinedText),
                title,
                officialSource: 'Disaster Management Centre (Sri Lanka)',
                sourceUrl: isSafeOfficialGovHref(link) ? link : 'https://www.dmc.gov.lk/',
                location: locationLabel,
                country: 'Sri Lanka',
                regionCode: 'LK',
                latitude: 7.8731,
                longitude: 80.7718,
                evacuationInstructions: description || title,
                severity: isExtreme ? 'extreme' : 'warning',
                issuedAt: new Date(safeIssued).toISOString(),
                expiresAt: new Date(safeIssued + 24 * 60 * 60 * 1000).toISOString(),
                status: 'active',
              });
              pushedFromRss += 1;
            }
            if (pushedFromRss > 0) break;
          } else {
            // Resilient HTML fallback: parse active warning links from DMC reports table if RSS had 0 warning items
            const linkMatches = bodyText.match(/<a\b[^>]*href=["'][^"']+["'][^>]*>[\s\S]*?<\/a>/gi) || [];
            let pushedFromHtml = 0;
            for (const anchor of linkMatches) {
              if (pushedFromHtml >= 4) break;
              const rawTitle = decodeXmlEntities(anchor);
              if (!rawTitle || rawTitle.length < 12 || rawTitle.length > 180) continue;
              if (
                !/\b(red\s*alert|amber\s*alert|early\s*warning|landslide\s*warning|flood\s*warning|tsunami\s*warning|cyclone\s*warning|evacuation\s*notice)\b/i.test(
                  rawTitle
                )
              ) {
                continue;
              }
              const hrefMatch = anchor.match(/href=["']([^"']+)["']/i);
              const resolvedHref = hrefMatch?.[1]
                ? hrefMatch[1].startsWith('http')
                  ? hrefMatch[1]
                  : `https://www.dmc.gov.lk/${hrefMatch[1].replace(/^\/+/, '')}`
                : 'https://www.dmc.gov.lk/';
              const matchedDistricts = SRI_LANKA_DISTRICTS.filter((d) =>
                new RegExp(`\\b${d}\\b`, 'i').test(rawTitle)
              );
              const locationLabel =
                matchedDistricts.length > 0
                  ? `${matchedDistricts.slice(0, 5).join(', ')} — Sri Lanka`
                  : 'Sri Lanka — Disaster Management Centre Advisory Zone';
              const isExtreme = /\b(level\s*3|red\s*alert|evacuat|tsunami|major\s*flood)\b/i.test(rawTitle);
              const nowIso = new Date().toISOString();

              pushIfAuthentic({
                alertId: `lk_dmc_rep_${sha1Short(rawTitle)}`,
                hazardType: classifyOfficialHazardType(rawTitle),
                title: rawTitle,
                officialSource: 'Disaster Management Centre (Sri Lanka)',
                sourceUrl: isSafeOfficialGovHref(resolvedHref) ? resolvedHref : 'https://www.dmc.gov.lk/',
                location: locationLabel,
                country: 'Sri Lanka',
                regionCode: 'LK',
                latitude: 7.8731,
                longitude: 80.7718,
                evacuationInstructions: rawTitle,
                severity: isExtreme ? 'extreme' : 'warning',
                issuedAt: nowIso,
                expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
                status: 'active',
              });
              pushedFromHtml += 1;
            }
          }
        }

        if (!dmcReached) {
          feedErrors.push(lastStatus ? `dmc.gov.lk HTTP ${lastStatus}` : 'dmc.gov.lk unavailable');
        }
      } catch (err) {
        feedErrors.push(`dmc.gov.lk unavailable: ${err instanceof Error ? err.message : 'network error'}`);
      }
    })(),

    // 3. GDACS (UN/EC Global Disaster Alert and Coordination System — All Countries Worldwide)
    (async () => {
      try {
        const res = await fetch('https://www.gdacs.org/xml/rss.xml', {
          headers: {
            'User-Agent': OFFICIAL_UA,
            Accept: 'application/rss+xml, application/xml, text/xml, */*',
          },
          signal: AbortSignal.timeout(9000),
        });
        if (!res.ok) {
          feedErrors.push(`GDACS HTTP ${res.status}`);
          return;
        }
        const xml = await res.text();
        const items = xml.match(/<item\b[\s\S]*?<\/item>/gi) || [];
        for (const item of items.slice(0, 20)) {
          const title = extractXmlTag(item, 'title');
          const description = extractXmlTag(item, 'description');
          const link = extractXmlTag(item, 'link') || 'https://www.gdacs.org/';
          const pubDate = extractXmlTag(item, 'pubDate');
          const alertLevel = extractXmlTag(item, 'gdacs:alertlevel').toLowerCase();
          const country = extractXmlTag(item, 'gdacs:country');
          const eventId = extractXmlTag(item, 'gdacs:eventid');
          const eventType = extractXmlTag(item, 'gdacs:eventtype').toUpperCase();
          const toDate = extractXmlTag(item, 'gdacs:todate');
          const rawLat = Number(extractXmlTag(item, 'geo:lat'));
          const rawLng = Number(extractXmlTag(item, 'geo:long'));
          if (!title) continue;

          const issuedMs = pubDate ? Date.parse(pubDate) : Date.now();
          if (alertLevel === 'green' && Number.isFinite(issuedMs) && Date.now() - issuedMs > 24 * 60 * 60 * 1000) {
            continue;
          }
          if (toDate && Number.isFinite(Date.parse(toDate)) && Date.parse(toDate) < Date.now() - 12 * 60 * 60 * 1000) {
            continue;
          }

          const hazardMap: Record<string, OfficialBulletinHazardType> = {
            EQ: 'earthquake',
            TC: 'cyclone',
            FL: 'flood',
            VO: 'earthquake',
            TS: 'tsunami',
            WF: 'wildfire',
            DR: 'severe_weather',
          };
          const hazardType = hazardMap[eventType] || classifyOfficialHazardType(`${title} ${description}`);
          const severity: IngestedOfficialBulletin['severity'] =
            alertLevel === 'red' ? 'extreme' : alertLevel === 'orange' ? 'warning' : 'advisory';

          pushIfAuthentic({
            alertId: `gdacs_${eventType || 'ev'}_${eventId || sha1Short(title)}`,
            hazardType,
            title,
            officialSource: 'GDACS Official Disaster Feed',
            sourceUrl: isSafeOfficialGovHref(link) ? link : 'https://www.gdacs.org/',
            location: country || 'Global Monitored Zone',
            country: country || undefined,
            regionCode: 'GLOBAL',
            latitude: Number.isFinite(rawLat) ? rawLat : undefined,
            longitude: Number.isFinite(rawLng) ? rawLng : undefined,
            shelterAdvice: description || title,
            severity,
            issuedAt: Number.isFinite(issuedMs) ? new Date(issuedMs).toISOString() : new Date().toISOString(),
            status: 'active',
          });
        }
      } catch (err) {
        feedErrors.push(`GDACS feed unavailable: ${err instanceof Error ? err.message : 'network error'}`);
      }
    })(),

    // 4. USGS Earthquake Hazards Program
    (async () => {
      try {
        const res = await fetch('https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_day.geojson', {
          signal: AbortSignal.timeout(4500),
        });
        if (!res.ok) {
          feedErrors.push(`USGS HTTP ${res.status}`);
          return;
        }
        const data = (await res.json()) as {
          features?: Array<{
            id: string;
            geometry?: { coordinates?: [number, number, number?] };
            properties: {
              title: string;
              place: string;
              time: number;
              mag: number;
              tsunami: number;
              url: string;
            };
          }>;
        };
        for (const f of (data.features || []).slice(0, 12)) {
          const p = f.properties;
          const coords = f.geometry?.coordinates;
          const qLng = Array.isArray(coords) ? coords[0] : undefined;
          const qLat = Array.isArray(coords) ? coords[1] : undefined;
          const isTsunami = p.tsunami === 1;
          const placeStr = p.place || 'Global Seismic Region';
          const commaParts = placeStr.split(',').map((s) => s.trim()).filter(Boolean);
          const inferredCountry = commaParts.length > 1 ? commaParts[commaParts.length - 1] : undefined;
          pushIfAuthentic({
            alertId: `usgs_${f.id}`,
            hazardType: isTsunami ? 'tsunami' : 'earthquake',
            title: p.title || `M${p.mag} Earthquake`,
            officialSource: 'USGS Earthquake Hazards Program',
            sourceUrl: p.url || 'https://earthquake.usgs.gov/',
            location: placeStr,
            country: inferredCountry,
            regionCode: 'GLOBAL',
            latitude: qLat,
            longitude: qLng,
            shelterAdvice: isTsunami
              ? `Magnitude ${p.mag} seismic event with official tsunami advisory near ${placeStr}. Move inland and to higher ground immediately.`
              : `Magnitude ${p.mag} earthquake recorded by USGS near ${placeStr}. Drop, Cover, and Hold On during shaking and stay clear of damaged structures.`,
            severity: p.mag >= 6.5 ? 'extreme' : p.mag >= 5.5 ? 'warning' : 'advisory',
            issuedAt: new Date(p.time || Date.now()).toISOString(),
            status: 'active',
          });
        }
      } catch (err) {
        feedErrors.push(`USGS feed unavailable: ${err instanceof Error ? err.message : 'network error'}`);
      }
    })(),

    // 5. NOAA National Weather Service CAP Alerts (United States)
    (async () => {
      try {
        const res = await fetch('https://api.weather.gov/alerts/active?status=actual&severity=Extreme,Severe', {
          headers: { 'User-Agent': OFFICIAL_UA },
          signal: AbortSignal.timeout(4500),
        });
        if (!res.ok) {
          feedErrors.push(`NOAA NWS HTTP ${res.status}`);
          return;
        }
        const data = (await res.json()) as {
          features?: Array<{
            id: string;
            properties: {
              event: string;
              headline: string;
              description?: string;
              areaDesc: string;
              severity: string;
              sent: string;
              expires?: string;
              instruction?: string;
              '@id'?: string;
            };
          }>;
        };
        const currentMs = Date.now();
        for (const f of (data.features || []).slice(0, 12)) {
          const p = f.properties;
          if (p.expires && Date.parse(p.expires) <= currentMs) continue;
          const ev = (p.event || '').toLowerCase();
          const hazardType: OfficialBulletinHazardType = ev.includes('flood')
            ? 'flood'
            : ev.includes('tsunami')
              ? 'tsunami'
              : ev.includes('hurricane') || ev.includes('cyclone') || ev.includes('typhoon')
                ? 'cyclone'
                : 'severe_weather';
          const cleanId = `noaa_${(f.id || sha1Short(`${p.event}:${p.areaDesc}`)).slice(-24)}`;
          const bulletinBody = (p.instruction || p.description || '').replace(/\s+/g, ' ').trim();
          pushIfAuthentic({
            alertId: cleanId,
            hazardType,
            title: p.headline || p.event || 'Severe Weather Alert',
            officialSource: 'NOAA National Weather Service',
            sourceUrl: p['@id'] || 'https://www.weather.gov/',
            location: (p.areaDesc || 'United States').slice(0, 180),
            country: 'United States',
            regionCode: 'US',
            expiresAt: p.expires,
            evacuationInstructions: bulletinBody ? bulletinBody.slice(0, 520) : undefined,
            severity: p.severity === 'Extreme' ? 'extreme' : 'warning',
            issuedAt: p.sent || new Date().toISOString(),
            status: 'active',
          });
        }
      } catch (err) {
        feedErrors.push(`NOAA feed unavailable: ${err instanceof Error ? err.message : 'network error'}`);
      }
    })(),

    // 6. MeteoAlarm / EUMETNET (Official European National Meteorological Services RSS/Atom CAP)
    (async () => {
      try {
        const meteoCandidates = [
          'https://feeds.meteoalarm.org/feeds/meteoalarm-legacy-rss-europe',
          'https://feeds.meteoalarm.org/feeds/meteoalarm-legacy-atom-europe',
        ];
        let xml = '';
        let lastStatus = 0;

        for (const feedUrl of meteoCandidates) {
          try {
            const res = await fetch(feedUrl, {
              headers: {
                'User-Agent': OFFICIAL_UA,
                Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*',
              },
              signal: AbortSignal.timeout(7000),
            });
            lastStatus = res.status;
            if (res.ok) {
              xml = await res.text();
              break;
            }
          } catch {
            // Try fallback feed URL
          }
        }

        if (!xml) {
          feedErrors.push(lastStatus ? `MeteoAlarm HTTP ${lastStatus}` : 'MeteoAlarm feed unavailable');
          return;
        }

        const entries =
          xml.match(/<entry\b[\s\S]*?<\/entry>/gi) ||
          xml.match(/<item\b[\s\S]*?<\/item>/gi) ||
          [];
        for (const entry of entries.slice(0, 16)) {
          const title = extractXmlTag(entry, 'title');
          const description = extractXmlTag(entry, 'description');
          const event = extractXmlTag(entry, 'cap:event');
          const areaDesc = extractXmlTag(entry, 'cap:areaDesc');
          const severityRaw = extractXmlTag(entry, 'cap:severity').toLowerCase();
          const expires = extractXmlTag(entry, 'cap:expires');
          const sent =
            extractXmlTag(entry, 'cap:sent') ||
            extractXmlTag(entry, 'updated') ||
            extractXmlTag(entry, 'pubDate');
          const author = extractXmlTag(entry, 'name') || 'MeteoAlarm (EUMETNET Official National Weather Services)';
          const link =
            extractXmlAttr(entry, 'link', 'href') ||
            extractXmlTag(entry, 'link') ||
            'https://www.meteoalarm.org/';
          const entryId = extractXmlTag(entry, 'id') || extractXmlTag(entry, 'guid');
          if (!title && !event) continue;
          if (expires && Number.isFinite(Date.parse(expires)) && Date.parse(expires) <= Date.now()) continue;

          const combined = `${title} ${event} ${description}`;
          const isExtreme = severityRaw === 'extreme' || /\b(red\b|extreme|level\s*4)\b/i.test(combined);
          const isSevere =
            isExtreme ||
            severityRaw === 'severe' ||
            /\b(orange\b|amber\b|severe|warning|level\s*3)\b/i.test(combined);
          if (!isSevere) continue;

          const safeUrl = isSafeOfficialGovHref(link) ? link : 'https://www.meteoalarm.org/';
          const agencyName = isVerifiedOfficialDisasterAgency(author, safeUrl).verified
            ? author
            : 'MeteoAlarm (EUMETNET Official National Weather Services)';

          pushIfAuthentic({
            alertId: `meteoalarm_${sha1Short(entryId || `${title}:${areaDesc}`)}`,
            hazardType: classifyOfficialHazardType(combined),
            title: title || event,
            officialSource: agencyName,
            sourceUrl: safeUrl,
            location: areaDesc || 'Europe Official Warning Area',
            regionCode: 'GLOBAL',
            shelterAdvice:
              description ||
              `${event || title}${areaDesc ? ` — Affected area: ${areaDesc}` : ''}`,
            severity: isExtreme ? 'extreme' : 'warning',
            issuedAt: sent && Number.isFinite(Date.parse(sent)) ? new Date(sent).toISOString() : new Date().toISOString(),
            expiresAt: expires && Number.isFinite(Date.parse(expires)) ? new Date(expires).toISOString() : undefined,
            status: 'active',
          });
        }
      } catch (err) {
        feedErrors.push(`MeteoAlarm feed unavailable: ${err instanceof Error ? err.message : 'network error'}`);
      }
    })(),

    // 7. BMKG Indonesia Official Seismic/Tsunami Feed
    (async () => {
      try {
        const res = await fetch('https://data.bmkg.go.id/DataMKG/TEWS/autogempa.json', {
          headers: { 'User-Agent': OFFICIAL_UA },
          signal: AbortSignal.timeout(4500),
        });
        if (!res.ok) return;
        const json = (await res.json()) as {
          Infogempa?: {
            gempa?: {
              DateTime?: string;
              Magnitude?: string;
              Wilayah?: string;
              Potensi?: string;
              Coordinates?: string;
            };
          };
        };
        const g = json.Infogempa?.gempa;
        if (!g?.DateTime || !g?.Wilayah) return;
        const issuedMs = Date.parse(g.DateTime);
        if (Number.isFinite(issuedMs) && Date.now() - issuedMs > MAX_BULLETIN_AGE_MS) return;
        const mag = Number(g.Magnitude || 0);
        if (mag < 5.0) return;
        const [latRaw, lngRaw] = (g.Coordinates || '').split(',').map(Number);
        pushIfAuthentic({
          alertId: `bmkg_${sha1Short(`${g.DateTime}:${g.Wilayah}`)}`,
          hazardType:
            /tsunami/i.test(g.Potensi || '') && !/tidak\s+berpotensi/i.test(g.Potensi || '')
              ? 'tsunami'
              : 'earthquake',
          title: `M${g.Magnitude} Earthquake — ${g.Wilayah}`,
          officialSource: 'BMKG Indonesia',
          sourceUrl: 'https://data.bmkg.go.id/',
          location: `${g.Wilayah}, Indonesia`,
          country: 'Indonesia',
          regionCode: 'ID',
          latitude: Number.isFinite(latRaw) ? latRaw : undefined,
          longitude: Number.isFinite(lngRaw) ? lngRaw : undefined,
          shelterAdvice: g.Potensi || `Official BMKG seismic bulletin for ${g.Wilayah}.`,
          severity: mag >= 6.5 ? 'extreme' : 'warning',
          issuedAt: Number.isFinite(issuedMs) ? new Date(issuedMs).toISOString() : new Date().toISOString(),
          status: 'active',
        });
      } catch {
        // Non-blocking regional feed
      }
    })(),

    // 8. NASA EONET Earth Observatory
    (async () => {
      try {
        const res = await fetch('https://eonet.gsfc.nasa.gov/api/v3/events?status=open&limit=12', {
          signal: AbortSignal.timeout(4500),
        });
        if (!res.ok) {
          feedErrors.push(`NASA EONET HTTP ${res.status}`);
          return;
        }
        const eData = (await res.json()) as {
          events?: Array<{
            id: string;
            title: string;
            link?: string;
            categories?: Array<{ id: string; title: string }>;
            sources?: Array<{ id: string; url: string }>;
            geometry?: Array<{ date: string; coordinates?: number[] }>;
          }>;
        };
        for (const ev of (eData.events || []).slice(0, 10)) {
          const catId = (ev.categories?.[0]?.id || '').toLowerCase();
          const hazardType: OfficialBulletinHazardType =
            catId === 'floods'
              ? 'flood'
              : catId === 'severestorms'
                ? 'cyclone'
                : catId === 'landslides'
                  ? 'landslide'
                  : catId === 'wildfires'
                    ? 'wildfire'
                    : 'severe_weather';
          const latestGeo = ev.geometry?.[ev.geometry.length - 1];
          const coords = latestGeo?.coordinates;
          const eLng = Array.isArray(coords) && typeof coords[0] === 'number' ? coords[0] : undefined;
          const eLat = Array.isArray(coords) && typeof coords[1] === 'number' ? coords[1] : undefined;
          const candidateUrl = ev.sources?.[0]?.url || ev.link || 'https://eonet.gsfc.nasa.gov/';
          const verifiedUrl = isSafeOfficialGovHref(candidateUrl)
            ? candidateUrl
            : 'https://eonet.gsfc.nasa.gov/';
          pushIfAuthentic({
            alertId: `eonet_${ev.id}`,
            hazardType,
            title: ev.title,
            officialSource: 'NASA EONET Earth Observatory',
            sourceUrl: verifiedUrl,
            location:
              typeof eLat === 'number' && typeof eLng === 'number'
                ? `${ev.title} (${eLat.toFixed(2)}, ${eLng.toFixed(2)})`
                : ev.title,
            regionCode: 'GLOBAL',
            latitude: eLat,
            longitude: eLng,
            severity: 'watch',
            issuedAt: latestGeo?.date || new Date().toISOString(),
            status: 'active',
          });
        }
      } catch (err) {
        feedErrors.push(`NASA EONET feed unavailable: ${err instanceof Error ? err.message : 'network error'}`);
      }
    })(),

    // 9. World Health Organization (WHO) Disease Outbreak News
    (async () => {
      try {
        const res = await fetch(
          'https://www.who.int/api/news/diseaseoutbreaknews?$orderby=PublicationDate%20desc&$top=8',
          {
            headers: { Accept: 'application/json', 'User-Agent': OFFICIAL_UA },
            signal: AbortSignal.timeout(4500),
          }
        );
        if (!res.ok) {
          feedErrors.push(`WHO HTTP ${res.status}`);
          return;
        }
        const whoData = (await res.json()) as {
          value?: Array<{
            Id?: string;
            DonId?: string;
            Title?: string;
            OverrideTitle?: string;
            Summary?: string;
            PublicationDate?: string;
            UrlName?: string;
          }>;
        };
        for (const item of (whoData.value || []).slice(0, 8)) {
          const rawTitle = String(item.OverrideTitle || item.Title || '').trim();
          if (!rawTitle) continue;
          const lower = rawTitle.toLowerCase();
          const isVirus =
            /\b(virus|covid|corona|ebola|marburg|mpox|flu|influenza|dengue|zika|nipah|measles|polio|mers|sars|avian|h5n1|chikungunya|lassa)\b/i.test(
              lower
            );
          const cleanSummary = String(item.Summary || '')
            .replace(/<[^>]*>/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 420);
          const dashParts = rawTitle.split(/\s*[–—-]\s*/);
          const inferredCountry =
            dashParts.length > 1 ? dashParts[dashParts.length - 1].trim().slice(0, 80) : '';
          const donSlug = item.UrlName ? String(item.UrlName).replace(/^\/+/, '') : '';
          pushIfAuthentic({
            alertId: `who_${String(item.DonId || item.Id || sha1Short(rawTitle)).slice(0, 60)}`,
            hazardType: isVirus ? 'virus_outbreak' : 'medical_emergency',
            title: rawTitle.slice(0, 180),
            officialSource: 'WHO Disease Outbreak News',
            sourceUrl: donSlug
              ? `https://www.who.int/emergencies/disease-outbreak-news/item/${donSlug}`
              : 'https://www.who.int/emergencies/disease-outbreak-news',
            location: inferredCountry || 'International Health Bulletin',
            country: inferredCountry || undefined,
            regionCode: 'GLOBAL',
            shelterAdvice:
              cleanSummary ||
              'Follow World Health Organization (WHO) and local Ministry of Health official guidance.',
            severity: 'warning',
            issuedAt: item.PublicationDate || new Date().toISOString(),
            status: 'active',
          });
        }
      } catch (err) {
        feedErrors.push(`WHO feed unavailable: ${err instanceof Error ? err.message : 'network error'}`);
      }
    })(),

    // 10. NOAA Space Weather Prediction Center (SWPC) — Official Solar Storm & Geomagnetic Alerts (Worldwide)
    (async () => {
      try {
        const res = await fetch('https://services.swpc.noaa.gov/products/alerts.json', {
          headers: { Accept: 'application/json', 'User-Agent': OFFICIAL_UA },
          signal: AbortSignal.timeout(4500),
        });
        if (!res.ok) {
          feedErrors.push(`NOAA SWPC HTTP ${res.status}`);
          return;
        }
        const rows = (await res.json()) as Array<{
          product_id?: string;
          issue_datetime?: string;
          message?: string;
        }>;
        const nowMs = Date.now();
        for (const row of (Array.isArray(rows) ? rows : []).slice(0, 10)) {
          const msg = String(row.message || '').trim();
          if (!msg) continue;
          const issuedStr = row.issue_datetime ? `${row.issue_datetime.replace(' ', 'T')}Z` : '';
          const issuedMs = issuedStr ? Date.parse(issuedStr) : nowMs;
          if (Number.isFinite(issuedMs) && nowMs - issuedMs > MAX_BULLETIN_AGE_MS) continue;
          const isSignificant =
            /\b(WARNING|ALERT|WATCH)\b/i.test(msg) &&
            /\b(Geomagnetic|K-index|Solar\s*Radiation|Radio\s*Blackout|X-ray\s*Flux|Proton|CME|G[2-5]|S[2-5]|R[2-5])\b/i.test(
              msg
            );
          if (!isSignificant) continue;

          const lines = msg
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean);
          const headlineLine =
            lines.find((l) => /^(ALERT|WARNING|WATCH):/i.test(l)) ||
            lines.find((l) => /Geomagnetic|Solar|Radio Blackout|Proton/i.test(l)) ||
            'NOAA Space Weather Alert';
          const cleanTitle = headlineLine.replace(/^(ALERT|WARNING|WATCH):\s*/i, '').slice(0, 180);
          const summaryLines = lines
            .filter(
              (l) =>
                !/^(Space Weather Message Code|Serial Number|Issue Time|NOAA Space Weather Scale|www\.swpc)/i.test(l)
            )
            .slice(0, 4)
            .join(' ')
            .slice(0, 380);
          const isExtreme = /\b(G4|G5|S4|S5|R4|R5|EXTREME|SEVERE)\b/i.test(msg);
          const isWarning = isExtreme || /\b(WARNING|ALERT|G3|S3|R3)\b/i.test(msg);

          pushIfAuthentic({
            alertId: `swpc_${sha1Short(`${row.product_id || ''}:${row.issue_datetime || ''}:${cleanTitle}`)}`,
            hazardType: 'nasa_alert',
            title: `Space Weather: ${cleanTitle}`.slice(0, 180),
            officialSource: 'NOAA Space Weather Prediction Center (SWPC)',
            sourceUrl: 'https://www.swpc.noaa.gov/',
            location: 'Global (Earth Space Weather)',
            country: 'Global (Worldwide)',
            regionCode: 'GLOBAL',
            shelterAdvice:
              summaryLines ||
              'Official NOAA SWPC solar-storm / geomagnetic advisory. Minor GPS, radio, or satellite disruptions are possible.',
            severity: isExtreme ? 'extreme' : isWarning ? 'warning' : 'watch',
            issuedAt: Number.isFinite(issuedMs) ? new Date(issuedMs).toISOString() : new Date().toISOString(),
            expiresAt: new Date((Number.isFinite(issuedMs) ? issuedMs : nowMs) + 24 * 60 * 60 * 1000).toISOString(),
            status: 'active',
          });
        }
      } catch (err) {
        feedErrors.push(`NOAA SWPC unavailable: ${err instanceof Error ? err.message : 'network error'}`);
      }
    })(),

    // 11. NASA DONKI Official Space Weather Notifications (Solar Flares, CME, Geomagnetic Storms — Worldwide)
    (async () => {
      try {
        const startDate = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString().slice(0, 10);
        const res = await fetch(
          `https://kauai.ccmc.gsfc.nasa.gov/DONKI/WS/get/notifications?startDate=${startDate}&type=all`,
          {
            headers: { Accept: 'application/json', 'User-Agent': OFFICIAL_UA },
            signal: AbortSignal.timeout(4500),
          }
        );
        if (!res.ok) return;
        const list = (await res.json()) as Array<{
          messageID?: string;
          messageType?: string;
          messageIssueTime?: string;
          messageURL?: string;
          messageBody?: string;
        }>;
        for (const item of (Array.isArray(list) ? list : []).slice(0, 6)) {
          const msgType = String(item.messageType || '').trim();
          if (!/^(CME|FLR|GST|SEP|RBE|IPS)$/i.test(msgType)) continue;
          const issuedMs = item.messageIssueTime ? Date.parse(item.messageIssueTime) : Date.now();
          if (Number.isFinite(issuedMs) && Date.now() - issuedMs > MAX_BULLETIN_AGE_MS) continue;
          const rawBody = String(item.messageBody || '').replace(/\s+/g, ' ').trim();
          const summaryMatch = rawBody.match(/##\s*Summary:\s*([^#]+)/i);
          const conciseSummary = (summaryMatch?.[1] || rawBody).trim().slice(0, 320);
          const typeLabels: Record<string, string> = {
            CME: 'Coronal Mass Ejection (CME)',
            FLR: 'Solar Flare Activity',
            GST: 'Geomagnetic Storm',
            SEP: 'Solar Energetic Particle Event',
            RBE: 'Radiation Belt Enhancement',
            IPS: 'Interplanetary Shock',
          };
          const url = item.messageURL && isSafeOfficialGovHref(item.messageURL)
            ? item.messageURL
            : 'https://kauai.ccmc.gsfc.nasa.gov/DONKI/';

          pushIfAuthentic({
            alertId: `nasa_donki_${sha1Short(item.messageID || `${msgType}:${item.messageIssueTime}`)}`,
            hazardType: 'nasa_alert',
            title: `NASA Space Weather: ${typeLabels[msgType.toUpperCase()] || msgType}`,
            officialSource: 'NASA DONKI Space Weather',
            sourceUrl: url,
            location: 'Global (Earth Space Weather)',
            country: 'Global (Worldwide)',
            regionCode: 'GLOBAL',
            shelterAdvice:
              conciseSummary ||
              'Official NASA DONKI space weather notification. Monitor official meteorological and aviation advisories.',
            severity: msgType.toUpperCase() === 'GST' ? 'warning' : 'watch',
            issuedAt: Number.isFinite(issuedMs) ? new Date(issuedMs).toISOString() : new Date().toISOString(),
            expiresAt: new Date((Number.isFinite(issuedMs) ? issuedMs : Date.now()) + 36 * 60 * 60 * 1000).toISOString(),
            status: 'active',
          });
        }
      } catch {
        // Non-blocking official NASA feed
      }
    })(),

    // 12. ECDC Official Public Health & Communicable Disease Threats Feed
    (async () => {
      try {
        const res = await fetch('https://www.ecdc.europa.eu/en/taxonomy/term/1505/feed', {
          headers: { 'User-Agent': OFFICIAL_UA, Accept: 'application/rss+xml, application/xml, text/xml' },
          signal: AbortSignal.timeout(4500),
        });
        if (!res.ok) return;
        const xml = await res.text();
        const items = xml.match(/<item\b[\s\S]*?<\/item>/gi) || [];
        for (const item of items.slice(0, 5)) {
          const title = extractXmlTag(item, 'title');
          const description = extractXmlTag(item, 'description');
          const link = extractXmlTag(item, 'link') || 'https://www.ecdc.europa.eu/';
          const pubDate = extractXmlTag(item, 'pubDate');
          const issuedMs = pubDate ? Date.parse(pubDate) : Date.now();
          if (!title || (Number.isFinite(issuedMs) && Date.now() - issuedMs > MAX_BULLETIN_AGE_MS * 2)) continue;
          const combined = `${title} ${description}`;
          if (!/\b(outbreak|virus|threat|epidemic|disease|influenza|mpox|dengue|cholera|measles|health|alert)\b/i.test(combined)) {
            continue;
          }
          pushIfAuthentic({
            alertId: `ecdc_${sha1Short(`${title}:${pubDate}`)}`,
            hazardType: /\b(virus|influenza|mpox|dengue|measles|covid|ebola|outbreak)\b/i.test(combined)
              ? 'virus_outbreak'
              : 'medical_emergency',
            title: title.slice(0, 180),
            officialSource: 'ECDC Public Health Alerts',
            sourceUrl: isSafeOfficialGovHref(link) ? link : 'https://www.ecdc.europa.eu/',
            location: 'Europe / International Health Advisory',
            country: 'Global (Worldwide)',
            regionCode: 'GLOBAL',
            shelterAdvice:
              description.slice(0, 340) ||
              'Follow official ECDC and national Ministry of Health guidelines.',
            severity: 'advisory',
            issuedAt: Number.isFinite(issuedMs) ? new Date(issuedMs).toISOString() : new Date().toISOString(),
            status: 'active',
          });
        }
      } catch {
        // Non-blocking official health feed
      }
    })(),

    // 13. India NDMA SACHET / IMD Official National Disaster & Weather CAP Alerts
    (async () => {
      try {
        const res = await fetch('https://sachet.ndma.gov.in/cap_public_website/FetchAllAlertDetails', {
          headers: {
            'User-Agent': OFFICIAL_UA,
            Accept: 'application/json, */*',
          },
          signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) {
          feedErrors.push(`NDMA SACHET India HTTP ${res.status}`);
          return;
        }
        const rows = (await res.json()) as Array<{
          identifier?: string | number;
          alert_id_sdma_autoinc?: string | number;
          severity?: string;
          severity_color?: string;
          severity_level?: string;
          disaster_type?: string;
          area_description?: string;
          warning_message?: string;
          alert_source?: string;
          effective_start_time?: string;
          effective_end_time?: string;
          centroid?: string;
        }>;

        const nowMs = Date.now();
        for (const row of (Array.isArray(rows) ? rows : []).slice(0, 18)) {
          const disasterType = String(row.disaster_type || '').trim();
          const warningMessage = String(row.warning_message || '').replace(/\s+/g, ' ').trim();
          const areaDesc = String(row.area_description || '').replace(/\s+/g, ' ').trim();
          if (!disasterType && !warningMessage) continue;

          const startMs = row.effective_start_time
            ? Date.parse(String(row.effective_start_time).replace(/\bIST\b/i, '+0530'))
            : nowMs;
          const endMs = row.effective_end_time
            ? Date.parse(String(row.effective_end_time).replace(/\bIST\b/i, '+0530'))
            : NaN;
          if (Number.isFinite(endMs) && endMs <= nowMs) continue;

          let lat: number | undefined;
          let lng: number | undefined;
          if (typeof row.centroid === 'string' && row.centroid.includes(',')) {
            const [cLng, cLat] = row.centroid.split(',').map((v) => Number(v.trim()));
            if (Number.isFinite(cLat) && Number.isFinite(cLng) && Math.abs(cLat) <= 90 && Math.abs(cLng) <= 180) {
              lat = cLat;
              lng = cLng;
            }
          }

          const sevColor = String(row.severity_color || '').toLowerCase();
          const sevWord = String(row.severity || '').toLowerCase();
          const severity: IngestedOfficialBulletin['severity'] =
            sevColor === 'red' || sevWord.includes('extreme') || sevWord.includes('red')
              ? 'extreme'
              : sevColor === 'orange' || sevWord.includes('warning') || sevWord.includes('alert')
                ? 'warning'
                : sevColor === 'yellow' || sevWord.includes('watch')
                  ? 'watch'
                  : 'advisory';

          const rawSource = String(row.alert_source || '').trim();
          const officialSource = rawSource
            ? `National Disaster Management Authority (NDMA SACHET — ${rawSource})`
            : 'National Disaster Management Authority (NDMA SACHET — India)';

          const title =
            disasterType && areaDesc
              ? `${disasterType} — ${areaDesc}`
              : disasterType || warningMessage.slice(0, 140);

          const alertKey = String(row.identifier || row.alert_id_sdma_autoinc || sha1Short(`${title}:${areaDesc}`));

          pushIfAuthentic({
            alertId: `in_sachet_${alertKey.slice(0, 32)}`,
            hazardType: classifyOfficialHazardType(`${disasterType} ${warningMessage}`),
            title: title.slice(0, 180),
            officialSource,
            sourceUrl: 'https://sachet.ndma.gov.in/',
            location: areaDesc ? `${areaDesc}, India` : 'India',
            country: 'India',
            regionCode: 'IN',
            latitude: lat,
            longitude: lng,
            shelterAdvice: warningMessage.slice(0, 420) || title,
            severity,
            issuedAt: Number.isFinite(startMs) ? new Date(startMs).toISOString() : new Date().toISOString(),
            expiresAt: Number.isFinite(endMs) ? new Date(endMs).toISOString() : undefined,
            status: 'active',
          });
        }
      } catch (err) {
        feedErrors.push(`NDMA SACHET India unavailable: ${err instanceof Error ? err.message : 'network error'}`);
      }
    })(),

    // 14. UN OCHA / ReliefWeb Official Global Disasters (All Countries Worldwide)
    (async () => {
      try {
        const res = await fetch(
          'https://api.reliefweb.int/v1/disasters?appname=pkchat&limit=25&preset=latest&fields[include][]=name&fields[include][]=country&fields[include][]=date&fields[include][]=type&fields[include][]=status&fields[include][]=url',
          {
            headers: {
              'User-Agent': OFFICIAL_UA,
              Accept: 'application/json',
            },
            signal: AbortSignal.timeout(6500),
          }
        );
        if (!res.ok) {
          feedErrors.push(`ReliefWeb UN OCHA HTTP ${res.status}`);
          return;
        }
        const json = (await res.json()) as {
          data?: Array<{
            id?: string | number;
            fields?: {
              name?: string;
              status?: string;
              url?: string;
              date?: { created?: string; changed?: string };
              country?: Array<{ name?: string; iso3?: string }>;
              type?: Array<{ name?: string }>;
            };
          }>;
        };
        const nowMs = Date.now();
        const maxAgeMs = 45 * 24 * 60 * 60 * 1000;
        for (const item of json.data || []) {
          const f = item.fields;
          if (!f?.name) continue;
          const st = String(f.status || '').toLowerCase();
          if (st === 'past') continue;
          const issuedStr = f.date?.changed || f.date?.created || new Date().toISOString();
          const issuedMs = Date.parse(issuedStr);
          if (Number.isFinite(issuedMs) && nowMs - issuedMs > maxAgeMs) continue;

          const countries = Array.isArray(f.country) ? f.country : [];
          const primaryCountry = countries[0]?.name ? String(countries[0].name).trim() : '';
          const typeNames = Array.isArray(f.type)
            ? f.type.map((t) => t.name || '').filter(Boolean).join(', ')
            : '';
          const combined = `${f.name} ${typeNames}`;
          const safeUrl = f.url && isSafeOfficialGovHref(f.url) ? f.url : 'https://reliefweb.int/disasters';
          const countryNamesList = countries.map((c) => c.name || '').filter(Boolean).join(', ');

          pushIfAuthentic({
            alertId: `reliefweb_${String(item.id || sha1Short(f.name))}`,
            hazardType: classifyOfficialHazardType(combined),
            title: String(f.name).slice(0, 180),
            officialSource: 'UN OCHA / ReliefWeb Official Disasters',
            sourceUrl: safeUrl,
            location: countryNamesList || primaryCountry || 'Worldwide Monitored Country',
            country: primaryCountry || undefined,
            regionCode: st === 'alert' ? 'ALERT' : 'GLOBAL',
            shelterAdvice: typeNames
              ? `UN OCHA / ReliefWeb Official Situation (${typeNames}) — ${countryNamesList || 'Active region'}. Follow national civil defense authorities.`
              : `UN OCHA / ReliefWeb active disaster advisory for ${countryNamesList || 'affected zone'}.`,
            severity: st === 'alert' ? 'warning' : 'advisory',
            issuedAt: Number.isFinite(issuedMs) ? new Date(issuedMs).toISOString() : new Date().toISOString(),
            status: 'active',
          });
        }
      } catch (err) {
        feedErrors.push(`ReliefWeb UN OCHA unavailable: ${err instanceof Error ? err.message : 'network error'}`);
      }
    })(),

    // 15. UK Met Office Official Weather Warnings RSS
    (async () => {
      try {
        const res = await fetch('https://www.metoffice.gov.uk/public/data/PWSCache/WarningsRSS/Region/UK', {
          headers: { 'User-Agent': OFFICIAL_UA, Accept: 'application/rss+xml, application/xml, text/xml' },
          signal: AbortSignal.timeout(5000),
        });
        if (!res.ok) return;
        const xml = await res.text();
        const items = xml.match(/<item\b[\s\S]*?<\/item>/gi) || [];
        for (const item of items.slice(0, 8)) {
          const title = extractXmlTag(item, 'title');
          const description = extractXmlTag(item, 'description');
          const link = extractXmlTag(item, 'link') || 'https://www.metoffice.gov.uk/weather/warnings-and-advice';
          const pubDate = extractXmlTag(item, 'pubDate');
          const issuedMs = pubDate ? Date.parse(pubDate) : Date.now();
          if (!title || (Number.isFinite(issuedMs) && Date.now() - issuedMs > MAX_BULLETIN_AGE_MS)) continue;
          const combined = `${title} ${description}`;
          const isExtreme = /\bred\b/i.test(combined);
          const isWarning = isExtreme || /\bamber\b/i.test(combined);
          pushIfAuthentic({
            alertId: `ukmet_${sha1Short(`${title}:${pubDate}`)}`,
            hazardType: classifyOfficialHazardType(combined),
            title: title.slice(0, 180),
            officialSource: 'UK Met Office',
            sourceUrl: isSafeOfficialGovHref(link) ? link : 'https://www.metoffice.gov.uk/',
            location: 'United Kingdom',
            country: 'United Kingdom',
            regionCode: 'GB',
            latitude: 51.5072,
            longitude: -0.1276,
            shelterAdvice: description.slice(0, 420) || title,
            severity: isExtreme ? 'extreme' : isWarning ? 'warning' : 'watch',
            issuedAt: Number.isFinite(issuedMs) ? new Date(issuedMs).toISOString() : new Date().toISOString(),
            status: 'active',
          });
        }
      } catch {
        // Non-blocking regional feed
      }
    })(),

    // 16. Japan Meteorological Agency (JMA) Seismic Official Feed
    (async () => {
      try {
        const res = await fetch('https://www.jma.go.jp/bosai/quake/data/list.json', {
          headers: { 'User-Agent': OFFICIAL_UA, Accept: 'application/json' },
          signal: AbortSignal.timeout(4500),
        });
        if (!res.ok) return;
        const list = (await res.json()) as Array<{
          ctt?: string;
          eid?: string;
          at?: string;
          anm?: string;
          mag?: string;
          maxi?: string;
          ttl?: string;
          en_ttl?: string;
          en_anm?: string;
        }>;
        const nowMs = Date.now();
        for (const q of (Array.isArray(list) ? list : []).slice(0, 6)) {
          const mag = Number(q.mag || 0);
          if (!Number.isFinite(mag) || mag < 4.5) continue;
          const issuedMs = q.at ? Date.parse(q.at) : nowMs;
          if (Number.isFinite(issuedMs) && nowMs - issuedMs > MAX_BULLETIN_AGE_MS) continue;
          const area = String(q.en_anm || q.anm || 'Japan Region').trim();
          const title = `JMA M${q.mag} Seismic Report — ${area}`;
          pushIfAuthentic({
            alertId: `jma_${sha1Short(String(q.eid || q.ctt || title))}`,
            hazardType: 'earthquake',
            title: title.slice(0, 180),
            officialSource: 'Japan Meteorological Agency',
            sourceUrl: 'https://www.jma.go.jp/bosai/map.html',
            location: `${area}, Japan`,
            country: 'Japan',
            regionCode: 'JP',
            latitude: 35.6762,
            longitude: 139.6503,
            shelterAdvice: `JMA earthquake information (${q.en_ttl || q.ttl || 'Seismic report'}). Max seismic intensity: ${q.maxi || 'N/A'}.`,
            severity: mag >= 6.0 ? 'extreme' : 'warning',
            issuedAt: Number.isFinite(issuedMs) ? new Date(issuedMs).toISOString() : new Date().toISOString(),
            status: 'active',
          });
        }
      } catch {
        // Non-blocking regional feed
      }
    })(),
  ];

  await Promise.allSettled(tasks);
  return { bulletins, feedErrors };
}

export interface CountryWeatherBriefing {
  country: string;
  countryCode: string;
  locationLabel: string;
  temperatureC: number;
  windKmh: number;
  precipitationMm: number;
  rainProbabilityPct: number;
  weatherCode: number;
  conditionLabel: string;
  icon: string;
  isSevere: boolean;
  advisoryLevel: 'normal' | 'watch' | 'warning';
  advisoryText: string;
  officialPortalUrl: string;
  officialAgencyName: string;
  fetchedAt: string;
}

const COUNTRY_BRIEFING_META: Record<
  string,
  {
    name: string;
    code: string;
    lat: number;
    lng: number;
    label: string;
    agency: string;
    portalUrl: string;
  }
> = {
  LK: { name: 'Sri Lanka', code: 'LK', lat: 6.9271, lng: 79.8612, label: 'Colombo, Sri Lanka', agency: 'Department of Meteorology (Sri Lanka)', portalUrl: 'https://meteo.gov.lk/' },
  IN: { name: 'India', code: 'IN', lat: 13.0827, lng: 80.2707, label: 'Chennai / India', agency: 'India Meteorological Department (NDMA SACHET)', portalUrl: 'https://sachet.ndma.gov.in/' },
  GB: { name: 'United Kingdom', code: 'GB', lat: 51.5072, lng: -0.1276, label: 'London, United Kingdom', agency: 'UK Met Office', portalUrl: 'https://www.metoffice.gov.uk/' },
  US: { name: 'United States', code: 'US', lat: 38.9072, lng: -77.0369, label: 'Washington D.C., United States', agency: 'NOAA National Weather Service', portalUrl: 'https://www.weather.gov/' },
  CA: { name: 'Canada', code: 'CA', lat: 43.6532, lng: -79.3832, label: 'Toronto, Canada', agency: 'Environment and Climate Change Canada', portalUrl: 'https://weather.gc.ca/' },
  AU: { name: 'Australia', code: 'AU', lat: -33.8688, lng: 151.2093, label: 'Sydney, Australia', agency: 'Bureau of Meteorology (Australia)', portalUrl: 'https://www.bom.gov.au/' },
  SG: { name: 'Singapore', code: 'SG', lat: 1.3521, lng: 103.8198, label: 'Singapore', agency: 'National Environment Agency (NEA)', portalUrl: 'https://www.nea.gov.sg/' },
  AE: { name: 'United Arab Emirates', code: 'AE', lat: 25.2048, lng: 55.2708, label: 'Dubai, UAE', agency: 'National Center of Meteorology (UAE)', portalUrl: 'https://www.ncm.ae/' },
  MY: { name: 'Malaysia', code: 'MY', lat: 3.139, lng: 101.6869, label: 'Kuala Lumpur, Malaysia', agency: 'Malaysian Meteorological Department', portalUrl: 'https://www.met.gov.my/' },
  JP: { name: 'Japan', code: 'JP', lat: 35.6762, lng: 139.6503, label: 'Tokyo, Japan', agency: 'Japan Meteorological Agency', portalUrl: 'https://www.jma.go.jp/' },
  KR: { name: 'South Korea', code: 'KR', lat: 37.5665, lng: 126.978, label: 'Seoul, South Korea', agency: 'Korea Meteorological Administration', portalUrl: 'https://www.weather.go.kr/' },
  DE: { name: 'Germany', code: 'DE', lat: 52.52, lng: 13.405, label: 'Berlin, Germany', agency: 'Deutscher Wetterdienst', portalUrl: 'https://www.dwd.de/' },
  FR: { name: 'France', code: 'FR', lat: 48.8566, lng: 2.3522, label: 'Paris, France', agency: 'MeteoAlarm / Météo-France', portalUrl: 'https://www.meteoalarm.org/' },
  ES: { name: 'Spain', code: 'ES', lat: 40.4168, lng: -3.7038, label: 'Madrid, Spain', agency: 'AEMET / MeteoAlarm', portalUrl: 'https://www.aemet.es/' },
  BR: { name: 'Brazil', code: 'BR', lat: -23.5505, lng: -46.6333, label: 'São Paulo, Brazil', agency: 'INMET / WMO', portalUrl: 'https://severeweather.wmo.int/' },
  SA: { name: 'Saudi Arabia', code: 'SA', lat: 24.7136, lng: 46.6753, label: 'Riyadh, Saudi Arabia', agency: 'World Meteorological Organization (WMO)', portalUrl: 'https://severeweather.wmo.int/' },
  CH: { name: 'Switzerland', code: 'CH', lat: 47.3769, lng: 8.5417, label: 'Zurich, Switzerland', agency: 'MeteoAlarm EUMETNET', portalUrl: 'https://www.meteoalarm.org/' },
  NZ: { name: 'New Zealand', code: 'NZ', lat: -36.8485, lng: 174.7633, label: 'Auckland, New Zealand', agency: 'MetService New Zealand', portalUrl: 'https://www.metservice.com/' },
  ID: { name: 'Indonesia', code: 'ID', lat: -6.2088, lng: 106.8456, label: 'Jakarta, Indonesia', agency: 'BMKG Indonesia', portalUrl: 'https://www.bmkg.go.id/' },
  PH: { name: 'Philippines', code: 'PH', lat: 14.5995, lng: 120.9842, label: 'Manila, Philippines', agency: 'PAGASA / PHIVOLCS', portalUrl: 'https://www.pagasa.dost.gov.ph/' },
  BD: { name: 'Bangladesh', code: 'BD', lat: 23.8103, lng: 90.4125, label: 'Dhaka, Bangladesh', agency: 'Bangladesh Meteorological Department', portalUrl: 'https://www.bmd.gov.bd/' },
  PK: { name: 'Pakistan', code: 'PK', lat: 33.6844, lng: 73.0479, label: 'Islamabad, Pakistan', agency: 'Pakistan Meteorological Department', portalUrl: 'https://www.pmd.gov.pk/' },
};

const countryWeatherCache = new Map<
  string,
  {
    expiresAt: number;
    result: {
      snapshot: CountryWeatherBriefing | null;
      severeBulletin?: IngestedOfficialBulletin;
    };
  }
>();
const inFlightCountryWeather = new Map<
  string,
  Promise<{
    snapshot: CountryWeatherBriefing | null;
    severeBulletin?: IngestedOfficialBulletin;
  }>
>();

function resolveCountryBriefingMeta(country?: string, countryCode?: string) {
  const cleanCode = (countryCode || '').trim().toUpperCase();
  if (cleanCode && COUNTRY_BRIEFING_META[cleanCode]) {
    return COUNTRY_BRIEFING_META[cleanCode];
  }
  const cleanName = (country || '').trim().toLowerCase();
  if (cleanName) {
    const matched = Object.values(COUNTRY_BRIEFING_META).find(
      (entry) =>
        entry.name.toLowerCase() === cleanName ||
        entry.code.toLowerCase() === cleanName
    );
    if (matched) return matched;
  }
  return COUNTRY_BRIEFING_META.LK;
}

function mapWmoWeatherSummary(code: number): { icon: string; label: string } {
  if (code === 0) return { icon: '☀️', label: 'Clear Sky' };
  if (code >= 1 && code <= 3) return { icon: '⛅', label: 'Partly Cloudy' };
  if (code === 45 || code === 48) return { icon: '🌫️', label: 'Foggy' };
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return { icon: '🌧️', label: 'Rain Showers' };
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return { icon: '❄️', label: 'Snow / Ice' };
  if (code >= 95) return { icon: '⛈️', label: 'Thunderstorm' };
  return { icon: '🌤️', label: 'Fair' };
}

export async function fetchCountryWeatherSnapshotAndBulletin(params: {
  country?: string;
  countryCode?: string;
  lat?: number;
  lng?: number;
  district?: string;
}): Promise<{
  snapshot: CountryWeatherBriefing | null;
  severeBulletin?: IngestedOfficialBulletin;
}> {
  const meta = resolveCountryBriefingMeta(params.country, params.countryCode);
  const useLat =
    typeof params.lat === 'number' && Number.isFinite(params.lat) && Math.abs(params.lat) <= 90
      ? params.lat
      : meta.lat;
  const useLng =
    typeof params.lng === 'number' && Number.isFinite(params.lng) && Math.abs(params.lng) <= 180
      ? params.lng
      : meta.lng;

  const cacheKey = `${meta.code}:${useLat.toFixed(1)}:${useLng.toFixed(1)}`;
  const cached = countryWeatherCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.result;
  }

  const existingFlight = inFlightCountryWeather.get(cacheKey);
  if (existingFlight) {
    return existingFlight;
  }

  const task = (async () => {
    try {
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${encodeURIComponent(
        String(useLat)
      )}&longitude=${encodeURIComponent(
        String(useLng)
      )}&current=temperature_2m,precipitation,precipitation_probability,weather_code,wind_speed_10m,wind_gusts_10m&timezone=auto`;
      const res = await fetch(url, {
        signal: AbortSignal.timeout(4500),
        headers: { 'User-Agent': OFFICIAL_UA, Accept: 'application/json' },
      });
      if (!res.ok) {
        return { snapshot: null };
      }
      const data = (await res.json()) as {
        current?: {
          temperature_2m?: number;
          precipitation?: number;
          precipitation_probability?: number;
          weather_code?: number;
          wind_speed_10m?: number;
          wind_gusts_10m?: number;
        };
      };
      const cur = data.current;
      if (!cur || typeof cur.temperature_2m !== 'number') {
        return { snapshot: null };
      }

      const code = typeof cur.weather_code === 'number' ? cur.weather_code : 1;
      const windKmh = typeof cur.wind_speed_10m === 'number' ? Math.round(cur.wind_speed_10m) : 0;
      const precipMm = typeof cur.precipitation === 'number' ? Number(cur.precipitation.toFixed(1)) : 0;
      const rainPct =
        typeof cur.precipitation_probability === 'number' ? Math.round(cur.precipitation_probability) : 0;
      const tempC = Number(cur.temperature_2m.toFixed(1));
      const mapped = mapWmoWeatherSummary(code);

      const isThunderstorm = code >= 95;
      const isHeavyPrecip = code >= 65 || code === 82 || precipMm >= 6;
      const isHighWind = windKmh >= 45 || (typeof cur.wind_gusts_10m === 'number' && cur.wind_gusts_10m >= 60);
      const isExtremeTemp = tempC >= 39 || tempC <= -5;
      const isSevere = isThunderstorm || isHeavyPrecip || isHighWind || isExtremeTemp;
      const advisoryLevel: CountryWeatherBriefing['advisoryLevel'] =
        isThunderstorm || windKmh >= 65 || precipMm >= 12 || tempC >= 42
          ? 'warning'
          : isSevere
            ? 'watch'
            : 'normal';

      const displayCountry = (params.country || meta.name).trim() || meta.name;
      const locationLabel = params.district
        ? `${params.district}, ${displayCountry}`
        : meta.label;

      const advisoryText = isSevere
        ? `${mapped.label} observed (${tempC}°C, wind ${windKmh} km/h, rain ${precipMm} mm). Stay alert and follow ${meta.agency}.`
        : `Normal conditions observed in ${locationLabel} (${tempC}°C · ${mapped.label} · wind ${windKmh} km/h). Official feeds monitored continuously.`;

      const fetchedAt = new Date().toISOString();
      const snapshot: CountryWeatherBriefing = {
        country: displayCountry,
        countryCode: meta.code,
        locationLabel,
        temperatureC: tempC,
        windKmh,
        precipitationMm: precipMm,
        rainProbabilityPct: rainPct,
        weatherCode: code,
        conditionLabel: mapped.label,
        icon: mapped.icon,
        isSevere,
        advisoryLevel,
        advisoryText,
        officialPortalUrl: meta.portalUrl,
        officialAgencyName: meta.agency,
        fetchedAt,
      };

      let severeBulletin: IngestedOfficialBulletin | undefined;
      if (isSevere) {
        const candidate: IngestedOfficialBulletin = {
          alertId: `wmo_live_${meta.code.toLowerCase()}_${sha1Short(`${code}:${advisoryLevel}:${fetchedAt.slice(0, 13)}`)}`,
          hazardType: isHighWind && code >= 95 ? 'cyclone' : isHeavyPrecip ? 'flood' : 'severe_weather',
          title: `Live Meteorological ${advisoryLevel === 'warning' ? 'Warning' : 'Watch'}: ${mapped.label} — ${locationLabel}`,
          officialSource: 'World Meteorological Organization (WMO)',
          sourceUrl: 'https://severeweather.wmo.int/',
          location: locationLabel,
          country: displayCountry,
          regionCode: meta.code,
          latitude: useLat,
          longitude: useLng,
          shelterAdvice: advisoryText,
          severity: advisoryLevel === 'warning' ? 'warning' : 'watch',
          issuedAt: fetchedAt,
          expiresAt: new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString(),
          status: 'active',
        };
        if (isAuthenticOfficialBulletin({
          title: candidate.title,
          description: candidate.shelterAdvice,
          officialSource: candidate.officialSource,
          sourceUrl: candidate.sourceUrl,
        }).authentic) {
          severeBulletin = candidate;
        }
      }

      const result = { snapshot, severeBulletin };
      if (countryWeatherCache.size > 150) {
        const oldest = countryWeatherCache.keys().next().value;
        if (oldest) countryWeatherCache.delete(oldest);
      }
      countryWeatherCache.set(cacheKey, { expiresAt: Date.now() + 60_000, result });
      return result;
    } catch {
      return { snapshot: null };
    } finally {
      inFlightCountryWeather.delete(cacheKey);
    }
  })();

  inFlightCountryWeather.set(cacheKey, task);
  return task;
}
