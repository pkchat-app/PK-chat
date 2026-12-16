/**
 * Complete WhatsApp-Style Categorized Emoji Catalog (All 8 Standard Categories + Recents + Search).
 * Curated exclusively from universally supported Unicode color emoji codepoints so zero missing/tofu boxes (□)
 * ever appear across Android, iOS, Windows, macOS, and Linux WebViews.
 */

export type WhatsAppEmojiCategoryId =
  | 'recent'
  | 'smileys'
  | 'animals'
  | 'food'
  | 'travel'
  | 'activities'
  | 'objects'
  | 'symbols'
  | 'flags';

export interface WhatsAppEmojiCategory {
  id: Exclude<WhatsAppEmojiCategoryId, 'recent'>;
  label: string;
  icon: string;
  emojis: readonly string[];
}

export interface PkExclusiveMomentEmoji {
  id: string;
  glyph: string;
  label: string;
  sublabel: string;
  normalText: string;
  animatedText: string;
  effect?: 'rain' | 'sunrise' | 'night' | 'plane' | 'arrive' | 'hearts' | 'confetti' | 'sparks' | 'weather';
}

/**
 * Unique PK situational emojis & daily expressions,
 * working seamlessly in both Normal Emoji mode and Animation Emoji mode.
 */
export const PK_EXCLUSIVE_MOMENTS: readonly PkExclusiveMomentEmoji[] = [
  {
    id: 'on_the_way',
    glyph: '🚗',
    label: 'On the way',
    sublabel: 'Arriving soon',
    normalText: '🚗 On the way',
    animatedText: '🚗 On the way',
    effect: 'arrive',
  },
  {
    id: 'plane_flight',
    glyph: '✈️',
    label: 'Plane Flight',
    sublabel: '3D Flight & Landing',
    normalText: '✈️',
    animatedText: '✈️',
    effect: 'plane',
  },
  {
    id: 'rain_outside',
    glyph: '🌧️',
    label: 'Rain',
    sublabel: '3D Water Glass',
    normalText: '🌧️ Rainy vibes — stay cozy!',
    animatedText: '🌧️ Rain Shower',
    effect: 'rain',
  },
  {
    id: 'sunrise_morning',
    glyph: '🌅',
    label: 'Good Morning',
    sublabel: '3D Sunrise',
    normalText: '🌅 Good Morning! Wishing you a bright and peaceful day.',
    animatedText: '🌅 Good Morning! Wishing you a bright and peaceful day.',
    effect: 'sunrise',
  },
  {
    id: 'starry_night',
    glyph: '🌙',
    label: 'Good Night',
    sublabel: '3D Moon & Stars',
    normalText: '🌙 Good Night! Sweet dreams and peaceful sleep.',
    animatedText: '🌙 Good Night! Sweet dreams and peaceful sleep.',
    effect: 'night',
  },
  {
    id: 'pk_chat_i_love_you',
    glyph: '🩵',
    label: 'PK I love you',
    sublabel: 'Blue Glass Heart',
    normalText: '🩵 PK I love you',
    animatedText: '🩵 PK I love you',
    effect: 'hearts',
  },
  {
    id: 'take_care_pk',
    glyph: '🫂',
    label: 'Take Care',
    sublabel: 'Warm wish',
    normalText: '🫂💙 Take Care! Stay safe and well.',
    animatedText: '🫂💙 Take Care! Stay safe and well.',
  },
];

export const WHATSAPP_EMOJI_CATEGORIES: readonly WhatsAppEmojiCategory[] = [
  {
    id: 'smileys',
    label: 'Smileys & People',
    icon: '😀',
    emojis: [
      '😀', '😃', '😄', '😁', '😆', '😅', '🤣', '😂', '🙂', '🙃', '😉', '😊', '😇',
      '🥰', '😍', '🤩', '😘', '😗', '☺️', '😚', '😙', '🥲', '😋', '😛', '😜', '🤪', '😝',
      '🤑', '🤗', '🤭', '🫣', '🫢', '🤫', '🤔', '🫡', '🤐', '🤨', '😐', '😑', '😶', '🫠', '😏', '😒', '🙄',
      '😬', '🤥', '😌', '😔', '😪', '🤤', '😴', '😷', '🤒', '🤕', '🤢', '🤮', '🤧',
      '🥵', '🥶', '🥴', '😵', '🤯', '🤠', '🥳', '🥸', '😎', '🤓', '🧐', '😕', '🫤', '😟', '🙁',
      '☹️', '😮', '😯', '😲', '😳', '🥺', '🥹', '😦', '😧', '😨', '😰', '😥', '😢', '😭',
      '😱', '😖', '😣', '😞', '😓', '😩', '😫', '🥱', '😤', '😡', '😠', '🤬', '😈',
      '👿', '💀', '☠️', '💩', '🤡', '👹', '👺', '👻', '👽', '👾', '🤖', '😺', '😸',
      '😹', '😻', '😼', '😽', '🙀', '😿', '😾', '🙈', '🙉', '🙊', '💋', '💌', '💘',
      // Hands & Gestures (skin-tone eligible where supported by Unicode UTS #51)
      '👋', '🤚', '🖐️', '✋', '🖖', '👌', '🤌', '🤏', '✌️', '🤞', '🫰', '🤟', '🤘', '🤙', '👈',
      '👉', '👆', '🖕', '👇', '☝️', '👍', '👎', '✊', '👊', '🤛', '🤜', '👏', '🙌', '🫶',
      '👐', '🤲', '🤝', '🙏', '✍️', '💅', '🤳', '💪', '🦵', '🦶', '👂', '👃', '🧠',
      '👀', '👁️', '👅', '👄',
      // People & Roles
      '👶', '👧', '🧒', '👦', '👩', '🧑', '👨', '👵', '🧓', '👴', '👮', '👷', '💂',
      '🕵️', '👩‍⚕️', '👨‍⚕️', '👩‍🎓', '👨‍🎓', '👩‍🏫', '👨‍🏫', '👩‍💻', '👨‍💻', '👸', '🤴',
      '👼', '🎅', '🤶', '🦸', '🦹', '🧙', '🧚', '💁', '🙆', '🙅', '🙋', '🤦', '🤷',
      '🙇', '🚶', '🏃', '💃', '🕺', '🧘', '💑', '👪', '👨‍👩‍👧‍👦', '🗣️', '👤', '👥',
    ],
  },
  {
    id: 'animals',
    label: 'Animals & Nature',
    icon: '🐻',
    emojis: [
      '🐶', '🐱', '🐭', '🐹', '🐰', '🦊', '🐻', '🐼', '🐨', '🐯', '🦁', '🐮', '🐷',
      '🐽', '🐸', '🐵', '🐔', '🐧', '🐦', '🐤', '🐣', '🐥', '🦆', '🦅', '🦉', '🦇',
      '🐺', '🐗', '🐴', '🦄', '🐝', '🐛', '🦋', '🐌', '🐞', '🐜', '🦟', '🦗', '🕷️',
      '🦂', '🐢', '🐍', '🦎', '🦖', '🦕', '🐙', '🦑', '🦐', '🦞', '🦀', '🐡', '🐠',
      '🐟', '🐬', '🐳', '🐋', '🦈', '🐊', '🐅', '🐆', '🦓', '🦍', '🐘', '🦛', '🦏',
      '🐪', '🐫', '🦒', '🦘', '🐃', '🐂', '🐄', '🐎', '🐖', '🐏', '🐑', '🦙', '🐐',
      '🦌', '🐕', '🐩', '🐈', '🐓', '🦃', '🦚', '🦜', '🦢', '🕊️', '🐇', '🦝', '🦔',
      // Nature, Plants & Weather (includes Rain 🌧️🌦️⛈️ & Good Night 🌙🌟✨)
      '💐', '🌸', '💮', '🏵️', '🌹', '🥀', '🌺', '🌻', '🌼', '🌷', '🌱', '🌲', '🌳',
      '🌴', '🌵', '🌾', '🌿', '☘️', '🍀', '🍁', '🍂', '🍃', '🍄', '🌍', '🌎', '🌏',
      '🌑', '🌒', '🌓', '🌔', '🌕', '🌖', '🌗', '🌘', '🌙', '🌚', '🌛', '🌜', '☀️',
      '🌝', '🌞', '⭐', '🌟', '🌠', '☁️', '⛅', '⛈️', '🌤️', '🌥️', '🌦️', '🌧️', '🌨️',
      '🌩️', '🌪️', '🌫️', '🌬️', '🌈', '☂️', '☔', '⚡', '❄️', '☃️', '⛄', '☄️', '🔥',
      '💧', '🌊', '✨', '🌌',
    ],
  },
  {
    id: 'food',
    label: 'Food & Drink',
    icon: '🍕',
    emojis: [
      '🍇', '🍈', '🍉', '🍊', '🍋', '🍌', '🍍', '🥭', '🍎', '🍏', '🍐', '🍑', '🍒',
      '🍓', '🥝', '🍅', '🥥', '🥑', '🍆', '🥔', '🥕', '🌽', '🌶️', '🥒', '🥬', '🥦',
      '🧄', '🧅', '🥜', '🌰', '🍞', '🥐', '🥖', '🥨', '🥯', '🥞', '🧇', '🧀', '🍖',
      '🍗', '🥩', '🥓', '🍔', '🍟', '🍕', '🌭', '🥪', '🌮', '🌯', '🥙', '🧆', '🥚',
      '🍳', '🥘', '🍲', '🥣', '🥗', '🍿', '🧈', '🧂', '🥫', '🍱', '🍘', '🍙', '🍚',
      '🍛', '🍜', '🍝', '🍠', '🍢', '🍣', '🍤', '🍥', '🥮', '🍡', '🥟', '🥠', '🥡',
      '🍦', '🍧', '🍨', '🍩', '🍪', '🎂', '🍰', '🧁', '🥧', '🍫', '🍬', '🍭', '🍮',
      '🍯', '🍼', '🥛', '☕', '🍵', '🍶', '🍾', '🍷', '🍸', '🍹', '🍺', '🍻', '🥂',
      '🥃', '🥤', '🧃', '🧉', '🧊', '🥢', '🍽️', '🍴', '🥄',
    ],
  },
  {
    id: 'travel',
    label: 'Travel & Places',
    icon: '✈️',
    emojis: [
      '🚗', '🚕', '🚙', '🚌', '🚎', '🏎️', '🚓', '🚑', '🚒', '🚐', '🚚', '🚛', '🚜',
      '🏍️', '🛵', '🚲', '🛴', '🚨', '🚔', '🚍', '🚘', '🚖', '🚡', '🚠', '🚟', '🚃',
      '🚋', '🚞', '🚝', '🚄', '🚅', '🚈', '🚂', '🚆', '🚇', '🚊', '🚉', '✈️', '🛫',
      '🛬', '🛩️', '💺', '🛰️', '🚀', '🛸', '🚁', '🛶', '⛵', '🚤', '🛥️', '🛳️', '⛴️',
      '🚢', '⚓', '⛽', '🚧', '🚦', '🚥', '🚏', '🗺️', '🗿', '🗽', '🗼', '🏰', '🏯',
      '🏟️', '🎡', '🎢', '🎠', '⛲', '⛱️', '🏖️', '🏝️', '🏜️', '🌋', '⛰️', '🏔️', '🗻',
      '🏕️', '⛺', '🏠', '🏡', '🏘️', '🏚️', '🏗️', '🏢', '🏬', '🏣', '🏤', '🏥', '🏦',
      '🏨', '🏪', '🏫', '🏩', '💒', '🏛️', '⛪', '🕌', '🕍', '🛕', '🕋', '⛩️', '🌅',
      '🌄', '🌠', '🎇', '🎆', '🌇', '🌆', '🏙️', '🌃', '🌉', '🌁',
    ],
  },
  {
    id: 'activities',
    label: 'Activities',
    icon: '⚽',
    emojis: [
      '🎃', '🎄', '🎆', '🎇', '🧨', '✨', '🎈', '🎉', '🎊', '🎋', '🎍', '🎎', '🎏',
      '🎐', '🎑', '🧧', '🎀', '🎁', '🎗️', '🎟️', '🎫', '🎖️', '🏆', '🏅', '🥇', '🥈',
      '🥉', '⚽', '⚾', '🥎', '🏀', '🏐', '🏈', '🏉', '🎾', '🥏', '🎳', '🏏', '🏑',
      '🏒', '🥍', '🏓', '🏸', '🥊', '🥋', '🥅', '⛳', '⛸️', '🎣', '🤿', '🎽', '🎿',
      '🛷', '🥌', '🎯', '🪀', '🪁', '🎱', '🔮', '🎮', '🕹️', '🎰', '🎲', '🧩', '🧸',
      '♠️', '♥️', '♦️', '♣️', '♟️', '🃏', '🀄', '🎴', '🎭', '🖼️', '🎨', '🧵', '🧶',
      '🎼', '🎤', '🎧', '🎷', '🎸', '🎹', '🎺', '🎻', '🥁', '🎬', '🏹',
    ],
  },
  {
    id: 'objects',
    label: 'Objects',
    icon: '💡',
    emojis: [
      '👓', '🕶️', '🥽', '🥼', '🦺', '👔', '👕', '👖', '🧣', '🧤', '🧥', '🧦', '👗',
      '👘', '🥻', '👙', '👚', '👛', '👜', '👝', '🛍️', '🎒', '👞', '👟', '🥾', '🥿',
      '👠', '👡', '🩰', '👢', '👑', '👒', '🎩', '🎓', '🧢', '⛑️', '💄', '💍', '💎',
      '🔇', '🔈', '🔉', '🔊', '📢', '📣', '📯', '🔔', '🔕', '📱', '📲', '☎️', '📞',
      '📟', '📠', '🔋', '🔌', '💻', '🖥️', '🖨️', '⌨️', '🖱️', '💽', '💾', '💿', '📀',
      '🧮', '🎥', '🎞️', '📽️', '📺', '📷', '📸', '📹', '📼', '🔍', '🔎', '🕯️', '💡',
      '🔦', '🏮', '📔', '📕', '📖', '📗', '📘', '📙', '📚', '📓', '📒', '📃', '📜',
      '📄', '📰', '🗞️', '📑', '🔖', '🏷️', '💰', '💴', '💵', '💶', '💷', '💸', '💳',
      '🧾', '✉️', '📧', '📨', '📩', '📤', '📥', '📦', '📫', '📬', '📮', '✏️', '✒️',
      '🖋️', '🖊️', '🖌️', '🖍️', '📝', '💼', '📁', '📂', '📅', '📆', '🗓️', '📋', '📌',
      '📍', '📎', '🖇️', '📏', '📐', '✂️', '🗑️', '🔒', '🔓', '🔏', '🔐', '🔑', '🗝️',
      '🔨', '🪓', '⛏️', '⚒️', '🛠️', '🗡️', '⚔️', '🔫', '🛡️', '🔧', '🔩', '⚙️', '⚖️',
      '🔗', '⛓️', '🧰', '🧲', '🧪', '🧫', '🧬', '🔬', '🔭', '📡', '💉', '🩸', '💊',
      '🩹', '🩺', '🚪', '🛏️', '🛋️', '🪑', '🚽', '🚿', '🛁', '🪒', '🧴', '🧷', '🧹',
      '🧺', '🧻', '🧼', '🧽', '🧯', '🛒', '⏰', '⏱️', '⏲️', '🕰️', '⌛', '⏳', '🧭',
    ],
  },
  {
    id: 'symbols',
    label: 'Symbols',
    icon: '❤️',
    emojis: [
      '❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '🤎', '💔', '❣️', '💕', '💞',
      '💓', '💗', '💖', '💘', '💝', '💟', '☮️', '✝️', '☪️', '🕉️', '☸️', '✡️', '🔯',
      '🕎', '☯️', '☦️', '🛐', '⛎', '♈', '♉', '♊', '♋', '♌', '♍', '♎', '♏', '♐',
      '♑', '♒', '♓', '🆔', '⚛️', '🉑', '☢️', '☣️', '📴', '📳', '🆚', '💮', '🉐',
      '㊙️', '㊗️', '🈴', '🈵', '🈹', '🈲', '🅰️', '🅱️', '🆎', '🆑', '🅾️', '🆘', '❌',
      '⭕', '🛑', '⛔', '📛', '🚫', '💯', '💢', '♨️', '🚷', '🚯', '🚳', '🚱', '🔞',
      '📵', '🚭', '❗', '❕', '❓', '❔', '‼️', '⁉️', '🔅', '🔆', '〽️', '⚠️', '🚸',
      '🔱', '⚜️', '🔰', '♻️', '✅', '🈯', '💹', '❇️', '✳️', '❎', '🌐', '💠', 'Ⓜ️',
      '🌀', '💤', '🏧', '🚾', '♿', '🅿️', '🛂', '🛃', '🛄', '🛅', '🚹', '🚺', '🚼',
      '🚻', '🚮', '🎦', '📶', '🈁', '🔣', 'ℹ️', '🔤', '🔡', '🔠', '🆖', '🆗', '🆙',
      '🆒', '🆕', '🆓', '0️⃣', '1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣',
      '🔟', '🔢', '#️⃣', '*️⃣', '⏏️', '▶️', '⏸️', '⏯️', '⏹️', '⏺️', '⏭️', '⏮️', '⏩',
      '⏪', '⏫', '⏬', '◀️', '🔼', '🔽', '➡️', '⬅️', '⬆️', '⬇️', '↗️', '↘️', '↙️',
      '↖️', '↕️', '↔️', '↪️', '↩️', '⤴️', '⤵️', '🔀', '🔁', '🔂', '🔄', '🔃', '🎵',
      '🎶', '➕', '➖', '➗', '✖️', '♾️', '💲', '💱', '™️', '©️', '®️', '〰️', '➰',
      '➿', '🔚', '🔙', '🔛', '🔝', '🔜', '✔️', '☑️', '🔘', '🔴', '🟠', '🟡', '🔵',
      '🟣', '⚫', '⚪', '🟤', '🔺', '🔻', '🔸', '🔹', '🔶', '🔷', '🔳', '🔲', '▪️',
      '▫️', '◾', '◽', '◼️', '◻️', '🟥', '🟧', '🟨', '🟦', '🟪', '⬛', '⬜', '🟫',
      '🔇', '💬', '👁️‍🗨️', '🗨️', '🗯️', '💭', '🕐', '🕑', '🕒', '🕓', '🕔', '🕕',
    ],
  },
  {
    id: 'flags',
    label: 'Flags',
    icon: '🏳️',
    emojis: [
      '🏳️', '🏴', '🏁', '🚩', '🏳️‍🌈', '🏴‍☠️', '🇺🇳',
      '🇮🇳', '🇺🇸', '🇬🇧', '🇨🇦', '🇦🇺', '🇸🇬', '🇲🇾', '🇦🇪', '🇸🇦', '🇶🇦', '🇰🇼', '🇴🇲', '🇧🇭',
      '🇱🇰', '🇵🇰', '🇧🇩', '🇳🇵', '🇧🇹', '🇲🇻', '🇵🇭', '🇮🇩', '🇹🇭', '🇻🇳', '🇯🇵', '🇰🇷', '🇨🇳',
      '🇹🇼', '🇭🇰', '🇩🇪', '🇫🇷', '🇮🇹', '🇪🇸', '🇵🇹', '🇳🇱', '🇧🇪', '🇨🇭', '🇦🇹', '🇸🇪', '🇳🇴',
      '🇩🇰', '🇫🇮', '🇮🇪', '🇵🇱', '🇨🇿', '🇭🇺', '🇬🇷', '🇹🇷', '🇷🇺', '🇺🇦', '🇷🇴', '🇧🇷', '🇲🇽',
      '🇦🇷', '🇨🇴', '🇨🇱', '🇵🇪', '🇻🇪', '🇪🇨', '🇿🇦', '🇳🇬', '🇰🇪', '🇪🇬', '🇲🇦', '🇬🇭', '🇪🇹',
      '🇹🇿', '🇺🇬', '🇳🇿', '🇮🇱', '🇯🇴', '🇱🇧', '🇮🇶', '🇮🇷', '🇦🇫', '🇰🇿', '🇺🇿', '🇲🇲', '🇰🇭',
    ],
  },
];

/**
 * Curated keyword tags for instant WhatsApp-style emoji search across all 8 categories.
 */
const EMOJI_SEARCH_KEYWORDS: Record<string, string> = {
  '😂': 'joy laugh tears funny lol haha',
  '🤣': 'rofl laugh rolling floor funny',
  '😀': 'grin smile happy face',
  '😊': 'smile blush happy warm',
  '😍': 'love heart eyes crush',
  '🥰': 'love hearts adore smiling',
  '😘': 'kiss blow love',
  '😴': 'sleep good night zzz tired dream',
  '😭': 'cry sob tears sad',
  '😢': 'sad tear cry',
  '😡': 'angry mad rage',
  '🤬': 'swear curse mad angry',
  '🥳': 'party celebrate birthday',
  '😎': 'cool sunglasses swag',
  '🥺': 'pleading cute puppy eyes',
  '🤔': 'think hmm wonder',
  '🙏': 'pray thanks please namaste vanakkam',
  '👍': 'thumbs up ok yes like good',
  '👎': 'thumbs down no dislike bad',
  '🖕': 'middle finger rude fuck gesture hand',
  '👏': 'clap applause bravo hands',
  '🙌': 'raise hands celebrate hooray',
  '👋': 'wave hello hi bye',
  '👌': 'ok hand perfect',
  '✌️': 'peace victory two fingers',
  '🤞': 'fingers crossed luck',
  '💪': 'muscle strong gym flex',
  '🤝': 'handshake deal agree',
  '❤️': 'red heart love romance',
  '💙': 'blue heart love sky',
  '💔': 'broken heart sad',
  '💖': 'sparkling heart love',
  '🌧️': 'rain cloud shower weather wet',
  '🌦️': 'sun rain shower weather cloud',
  '⛈️': 'thunder storm rain lightning cloud',
  '🌙': 'moon crescent good night sleep evening',
  '🌟': 'glowing star good night shine',
  '✨': 'sparkles stars magic good night shine',
  '⭐': 'star night sky',
  '🌠': 'shooting star night wish',
  '🌌': 'milky way night sky stars',
  '❄️': 'snow snowflake winter cold',
  '🌨️': 'snow cloud snowfall winter',
  '☀️': 'sun sunny morning good morning bright sunrise',
  '🌅': 'sunrise good morning dawn morning light',
  '🌄': 'sunrise mountains morning good morning',
  '🚗': 'car arriving drive vanthen vanakkam travel',
  '🚙': 'suv car waiting outside drive',
  '🏍️': 'bike motorcycle arriving fast',
  '🌈': 'rainbow weather color',
  '🔥': 'fire hot lit flame',
  '🎉': 'party popper confetti celebrate',
  '🎊': 'confetti ball celebrate',
  '🎂': 'birthday cake celebrate',
  '🚀': 'rocket space launch fast',
  '⚡': 'lightning bolt electric fast',
  '🥁': 'drum drumroll music',
  '🌹': 'rose flower love',
  '🕊️': 'dove peace bird white',
  '🍕': 'pizza food',
  '🍔': 'burger food',
  '☕': 'coffee tea morning drink',
  '🇮🇳': 'india flag bharat indian',
  '🇺🇸': 'usa united states america flag',
  '🇬🇧': 'uk united kingdom britain flag',
  '🇨🇦': 'canada flag',
  '🇦🇺': 'australia flag',
  '🇸🇬': 'singapore flag',
  '🇲🇾': 'malaysia flag',
  '🇦🇪': 'uae dubai emirates flag',
  '🇸🇦': 'saudi arabia flag',
  '🇱🇰': 'sri lanka flag',
  '🇯🇵': 'japan flag',
  '🇰🇷': 'korea south korea flag',
  '🇩🇪': 'germany flag',
  '🇫🇷': 'france flag',
  '🇧🇷': 'brazil flag',
  '🇺🇳': 'united nations world peace flag',
  '🆘': 'sos emergency help alert',
  '💯': '100 hundred perfect score',
  '☮️': 'peace symbol world',
};

const RECENT_EMOJIS_STORAGE_KEY = 'pkchat_recent_emojis_v1';

export const DEFAULT_RECENT_EMOJIS: readonly string[] = [
  '😂', '❤️', '🙏', '👍', '🖕', '🌧️', '🌙', '😍', '🔥', '🎉', '👏', '😊', '😴', '✨', '🥳', '🇮🇳',
];

export function loadRecentEmojis(): string[] {
  if (typeof window === 'undefined') return [...DEFAULT_RECENT_EMOJIS];
  try {
    const raw = window.localStorage.getItem(RECENT_EMOJIS_STORAGE_KEY);
    if (!raw) return [...DEFAULT_RECENT_EMOJIS];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [...DEFAULT_RECENT_EMOJIS];
    const cleaned = parsed.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
    return cleaned.length > 0 ? cleaned.slice(0, 32) : [...DEFAULT_RECENT_EMOJIS];
  } catch {
    return [...DEFAULT_RECENT_EMOJIS];
  }
}

export function recordRecentEmoji(emoji: string): string[] {
  const trimmed = (emoji || '').trim();
  if (!trimmed) return loadRecentEmojis();
  const current = loadRecentEmojis().filter((e) => e !== trimmed);
  const next = [trimmed, ...current].slice(0, 32);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(RECENT_EMOJIS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Non-fatal storage limit
    }
  }
  return next;
}

/**
 * Fast client-side search across all 8 WhatsApp emoji categories (matches direct emoji glyph,
 * category label, or curated keyword aliases like "middle", "rain", "night", "india", "laugh").
 */
export function searchWhatsAppEmojis(query: string): string[] {
  const q = (query || '').trim().toLowerCase();
  if (!q) return [];
  const seen = new Set<string>();
  const matches: string[] = [];

  for (const cat of WHATSAPP_EMOJI_CATEGORIES) {
    const catMatches = cat.label.toLowerCase().includes(q) || cat.id.toLowerCase().includes(q);
    for (const em of cat.emojis) {
      if (seen.has(em)) continue;
      const kw = EMOJI_SEARCH_KEYWORDS[em] || '';
      if (catMatches || em.includes(q) || kw.includes(q)) {
        seen.add(em);
        matches.push(em);
      }
    }
  }
  return matches.slice(0, 96);
}
