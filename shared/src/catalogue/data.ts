/**
 * Built-in application catalogue.
 *
 * None of these profiles is marked verified: the URL schemes come from public
 * documentation or community knowledge and haven't been tested by LinkRouter
 * on a device. `evidence` records where each scheme comes from, and the app
 * shows a "Test" button that tries the scheme on the user's phone.
 *
 * The build script validates every default profile and writes catalogue.json.
 */
import type { Evidence, RoutingProfileInput, Swap } from "../schema/profile.js";
import type { CatalogueApp } from "./types.js";

type SwapInput = Omit<Partial<Swap>, "match" | "output"> & Pick<Swap, "id" | "name" | "match" | "output">;

function path(id: string, name: string, pattern: string, template: string, extra: Partial<SwapInput> = {}): SwapInput {
  return { id, name, match: { type: "path", pattern }, output: { type: "template", template }, ...extra };
}

function app(
  entry: Omit<CatalogueApp, "defaultProfile" | "extraSchemes"> & {
    extraSchemes?: string[];
    swaps: SwapInput[];
    converters?: RoutingProfileInput["converters"];
    contentTypes: string[];
    limitations?: string[];
  },
): CatalogueApp {
  const { swaps, converters, contentTypes, limitations, ...info } = entry;
  const extraSchemes = entry.extraSchemes ?? [];
  const defaultProfile: RoutingProfileInput = {
    schemaVersion: 2,
    id: info.id,
    name: info.name,
    description: info.description,
    enabled: true,
    app: {
      scheme: info.scheme,
      extraSchemes,
      ...(info.bundleIdentifier ? { bundleIdentifier: info.bundleIdentifier } : {}),
      symbol: info.symbol,
      color: info.color,
      category: info.category,
    },
    domains: info.domains,
    swaps: swaps as RoutingProfileInput["swaps"],
    converters: converters ?? [],
    ordering: "specificity",
    fallback: { type: "next" },
    metadata: {
      author: "LinkRouter",
      version: 1,
      verified: false,
      source: "catalogue",
      catalogueId: info.id,
      contentTypes,
      limitations: limitations ?? info.compatibility,
      evidence: info.evidence,
    },
  };
  return { ...info, extraSchemes, defaultProfile };
}

const community = (claim: string): Evidence => ({ claim, source: "community" });
const docs = (claim: string, url: string): Evidence => ({ claim, source: "documentation", url });

const NOT_A_USER = "^/(p|reel|reels|explore|stories|accounts|direct|about|developer|legal|tv)(/|$)";
const X_RESERVED = "^/(home|explore|search|i|settings|notifications|messages|hashtag|compose|login|logout|signup|tos|privacy|intent|share)(/|$)";

export const CATALOGUE: CatalogueApp[] = [
  app({
    id: "youtube",
    name: "YouTube",
    category: "Video",
    description: "Opens YouTube videos, Shorts, channels and playlists in the YouTube app (or a client that registers youtube://).",
    scheme: "youtube",
    extraSchemes: ["vnd.youtube"],
    bundleIdentifier: "com.google.ios.youtube",
    domains: ["youtube.com", "youtu.be"],
    symbol: "play.rectangle.fill",
    color: "#FF0000",
    deepLinks: [
      { name: "Video", example: "youtube://www.youtube.com/watch?v=dQw4w9WgXcQ" },
      { name: "Short", example: "youtube://www.youtube.com/shorts/abc123" },
    ],
    compatibility: [
      "Modified YouTube clients usually register the same youtube:// scheme. If several are installed, iOS picks one.",
      "music.youtube.com isn't included. Add it as a separate app if you use YouTube Music.",
    ],
    evidence: [community("The YouTube app opens youtube://www.youtube.com/<path> URLs")],
    contentTypes: ["video", "short", "channel", "playlist", "live"],
    swaps: [
      path("watch-time", "Video at a timestamp", "/watch?v={id}&t={t}", "youtube://www.youtube.com/watch?v={id}&t={t}"),
      path("watch", "Videos", "/watch?v={id}", "youtube://www.youtube.com/watch?v={id}"),
      path("shorts", "Shorts", "/shorts/{id}", "youtube://www.youtube.com/shorts/{id}"),
      path("live", "Live streams", "/live/{id}", "youtube://www.youtube.com/watch?v={id}"),
      path("short-link-time", "youtu.be links at a timestamp", "/{id}?t={t}", "youtube://www.youtube.com/watch?v={id}&t={t}", { domains: ["youtu.be"] }),
      path("short-link", "youtu.be links", "/{id}", "youtube://www.youtube.com/watch?v={id}", { domains: ["youtu.be"] }),
      path("playlist", "Playlists", "/playlist?list={list}", "youtube://www.youtube.com/playlist?list={list}"),
      path("everything-else", "Channels and everything else", "/*", "youtube://www.youtube.com/{pathAndQuery}", {
        conditions: [{ type: "path", op: "notMatches", value: "^/(embed|redirect|signin|logout|account|t/|about|howyoutubeworks)" }],
        domains: ["youtube.com"],
      }),
    ],
  }),
  app({
    id: "spotify",
    name: "Spotify",
    category: "Music",
    description: "Opens Spotify tracks, albums, artists, playlists, episodes and shows in the Spotify app.",
    scheme: "spotify",
    bundleIdentifier: "com.spotify.client",
    domains: ["open.spotify.com"],
    symbol: "music.note",
    color: "#1DB954",
    deepLinks: [{ name: "Track", example: "spotify:track:4uLU6hMCjMI75M1A2tKUQC" }],
    compatibility: [
      "spotify.link short links don't contain the item id. They work once Safari has followed them to open.spotify.com.",
    ],
    evidence: [docs("Spotify URIs have the form spotify:<type>:<id>", "https://developer.spotify.com/documentation/web-api/concepts/spotify-uris-ids")],
    contentTypes: ["track", "album", "artist", "playlist", "episode", "show"],
    swaps: [
      path("content", "Tracks, albums, artists, playlists, episodes and shows", "/{type}/{id}", "spotify:{type}:{id}", {
        conditions: [{ type: "path", op: "matches", value: "^/(track|album|artist|playlist|episode|show)/" }],
      }),
      path("intl-content", "Localised links (/intl-xx/...)", "/{locale}/{type}/{id}", "spotify:{type}:{id}", {
        conditions: [{ type: "path", op: "matches", value: "^/intl-[a-z-]+/(track|album|artist|playlist|episode|show)/" }],
      }),
      path("user", "User profiles", "/user/{id}", "spotify:user:{id}"),
    ],
  }),
  app({
    id: "reddit",
    name: "Reddit",
    category: "Social",
    description: "Opens Reddit posts, subreddits and profiles in the Reddit app.",
    scheme: "reddit",
    bundleIdentifier: "com.reddit.Reddit",
    domains: ["reddit.com", "old.reddit.com", "new.reddit.com"],
    symbol: "bubble.left.and.bubble.right.fill",
    color: "#FF4500",
    deepLinks: [{ name: "Post", example: "reddit:///r/apple/comments/abc123" }],
    compatibility: [
      "The exact deep-link format isn't documented by Reddit. If links only open the app's home screen, edit the template.",
      "redd.it and /s/ share links redirect in Safari first, then open in the app.",
    ],
    evidence: [community("The Reddit app registers the reddit:// scheme")],
    contentTypes: ["post", "subreddit", "user"],
    swaps: [
      path("content", "Posts, subreddits and users", "/*", "reddit:///{pathAndQuery}", {
        conditions: [{ type: "path", op: "matches", value: "^/(r|u|user)/" }],
      }),
    ],
  }),
  app({
    id: "apollo",
    name: "Apollo (sideloaded)",
    category: "Social",
    description: "Opens Reddit links in a sideloaded Apollo build.",
    scheme: "apollo",
    bundleIdentifier: "com.christianselig.Apollo",
    domains: ["reddit.com", "old.reddit.com", "new.reddit.com"],
    symbol: "a.circle.fill",
    color: "#5A67D8",
    deepLinks: [{ name: "Post", example: "apollo://reddit.com/r/apple/comments/abc123" }],
    compatibility: ["Don't enable this together with the Reddit profile. Both handle reddit.com and the first one in your list wins."],
    evidence: [community("Apollo opens apollo://reddit.com/<path> URLs")],
    contentTypes: ["post", "subreddit", "user"],
    swaps: [
      path("content", "Posts, subreddits and users", "/*", "apollo://reddit.com/{pathAndQuery}", {
        conditions: [{ type: "path", op: "matches", value: "^/(r|u|user)/" }],
      }),
    ],
  }),
  app({
    id: "discord",
    name: "Discord",
    category: "Social",
    description: "Opens Discord invites and channel links in the Discord app.",
    scheme: "discord",
    bundleIdentifier: "com.hammerandchisel.discord",
    domains: ["discord.com", "discord.gg", "discordapp.com"],
    symbol: "gamecontroller.fill",
    color: "#5865F2",
    deepLinks: [
      { name: "Invite", example: "discord://-/invite/abc123" },
      { name: "Channel", example: "discord://-/channels/123/456" },
    ],
    compatibility: ["Discord doesn't document its URL scheme. Test the invite link before relying on it."],
    evidence: [community("The Discord app opens discord://-/<path> URLs")],
    contentTypes: ["invite", "channel"],
    swaps: [
      path("short-invite", "discord.gg invites", "/{code}", "discord://-/invite/{code}", { domains: ["discord.gg"] }),
      path("invite", "Invites", "/invite/{code}", "discord://-/invite/{code}", { domains: ["discord.com", "discordapp.com"] }),
      path("channel", "Channels and messages", "/channels/{rest*}", "discord://-/channels/{rest}", { domains: ["discord.com", "discordapp.com"] }),
    ],
  }),
  app({
    id: "instagram",
    name: "Instagram",
    category: "Social",
    description: "Opens Instagram profiles and hashtags in the Instagram app.",
    scheme: "instagram",
    bundleIdentifier: "com.burbn.instagram",
    domains: ["instagram.com"],
    symbol: "camera.fill",
    color: "#E1306C",
    deepLinks: [
      { name: "Profile", example: "instagram://user?username=instagram" },
      { name: "Hashtag", example: "instagram://tag?name=sunset" },
    ],
    compatibility: ["Posts and reels (/p/, /reel/) aren't supported: Instagram's scheme needs a numeric media id that the web URL doesn't contain."],
    evidence: [community("Instagram's iPhone hooks: instagram://user?username=, instagram://tag?name=")],
    contentTypes: ["profile", "hashtag"],
    swaps: [
      path("tag", "Hashtags", "/explore/tags/{tag}", "instagram://tag?name={tag}"),
      path("profile", "Profiles", "/{user}", "instagram://user?username={user}", {
        conditions: [{ type: "path", op: "notMatches", value: NOT_A_USER }],
      }),
    ],
  }),
  app({
    id: "tiktok",
    name: "TikTok",
    category: "Video",
    description: "Opens TikTok videos in the TikTok app.",
    scheme: "snssdk1233",
    extraSchemes: ["tiktok"],
    bundleIdentifier: "com.zhiliaoapp.musically",
    domains: ["tiktok.com"],
    symbol: "music.note.tv",
    color: "#FE2C55",
    deepLinks: [{ name: "Video", example: "snssdk1233://aweme/detail/7000000000000000000" }],
    compatibility: [
      "Uses the global TikTok app's snssdk1233:// scheme. Regional builds may use a different one.",
      "vm.tiktok.com short links redirect in Safari first.",
    ],
    evidence: [community("The global TikTok app opens snssdk1233://aweme/detail/<video id>")],
    contentTypes: ["video"],
    swaps: [path("video", "Videos", "/{user}/video/{id}", "snssdk1233://aweme/detail/{id}")],
  }),
  app({
    id: "x",
    name: "X",
    category: "Social",
    description: "Opens posts and profiles from x.com and twitter.com in the X app.",
    scheme: "twitter",
    bundleIdentifier: "com.atebits.Tweetie2",
    domains: ["x.com", "twitter.com"],
    symbol: "at",
    color: "#1D9BF0",
    deepLinks: [
      { name: "Post", example: "twitter://status?id=20" },
      { name: "Profile", example: "twitter://user?screen_name=jack" },
    ],
    compatibility: ["The X app still uses the twitter:// scheme."],
    evidence: [community("twitter://status?id= and twitter://user?screen_name= from the original Twitter iOS URL scheme")],
    contentTypes: ["post", "profile", "hashtag"],
    swaps: [
      path("status", "Posts", "/{user}/status/{id}", "twitter://status?id={id}"),
      path("status-extra", "Posts with photo/analytics paths", "/{user}/status/{id}/{rest*}", "twitter://status?id={id}"),
      path("hashtag", "Hashtags", "/hashtag/{tag}", "twitter://search?query=%23{tag}"),
      path("profile", "Profiles", "/{user}", "twitter://user?screen_name={user}", {
        conditions: [{ type: "path", op: "notMatches", value: X_RESERVED }],
      }),
    ],
  }),
  app({
    id: "twitch",
    name: "Twitch",
    category: "Video",
    description: "Opens Twitch channels and videos in the Twitch app.",
    scheme: "twitch",
    bundleIdentifier: "tv.twitch",
    domains: ["twitch.tv"],
    symbol: "tv.fill",
    color: "#9146FF",
    deepLinks: [
      { name: "Channel", example: "twitch://stream/twitch" },
      { name: "Video", example: "twitch://video/123456789" },
    ],
    compatibility: ["Clip links aren't converted."],
    evidence: [community("The Twitch app opens twitch://stream/<channel> and twitch://video/<id>")],
    contentTypes: ["channel", "video"],
    swaps: [
      path("video", "Videos", "/videos/{id}", "twitch://video/{id}"),
      path("channel", "Channels", "/{channel}", "twitch://stream/{channel}", {
        conditions: [{ type: "path", op: "notMatches", value: "^/(directory|downloads|jobs|p|settings|subscriptions|inventory|wallet|search|videos)(/|$)" }],
      }),
    ],
  }),
  app({
    id: "google-maps",
    name: "Google Maps",
    category: "Navigation",
    description: "Opens Google Maps links in the Google Maps app.",
    scheme: "comgooglemapsurl",
    extraSchemes: ["comgooglemaps"],
    bundleIdentifier: "com.google.Maps",
    domains: ["google.com", "maps.google.com"],
    symbol: "map.fill",
    color: "#34A853",
    deepLinks: [{ name: "Any Maps URL", example: "comgooglemapsurl://www.google.com/maps/place/Big+Ben" }],
    compatibility: [
      "Only google.com is included. Add your country's Google domain (e.g. google.co.uk) if you use it.",
      "maps.app.goo.gl short links redirect in Safari first.",
    ],
    evidence: [docs("Replace https:// with comgooglemapsurl:// to open a Google Maps URL in the app", "https://developers.google.com/maps/documentation/urls/ios-urlscheme")],
    contentTypes: ["place", "directions", "search"],
    swaps: [
      path("maps", "Maps pages", "/maps*", "comgooglemapsurl://{host}/{pathAndQuery}", { domains: ["google.com"] }),
      path("maps-host", "maps.google.com", "/*", "comgooglemapsurl://{host}/{pathAndQuery}", { domains: ["maps.google.com"] }),
    ],
  }),
  app({
    id: "apple-music",
    name: "Apple Music",
    category: "Music",
    description: "Opens music.apple.com links in the Music app.",
    scheme: "music",
    bundleIdentifier: "com.apple.Music",
    domains: ["music.apple.com"],
    symbol: "music.quarternote.3",
    color: "#FA243C",
    deepLinks: [{ name: "Album", example: "music://music.apple.com/us/album/1440857781" }],
    compatibility: ["Requires the Music app (it can be deleted and reinstalled from the App Store)."],
    evidence: [community("The Music app opens music://music.apple.com/<path>")],
    contentTypes: ["album", "song", "playlist", "artist"],
    swaps: [path("content", "Albums, songs, playlists and artists", "/*", "music://music.apple.com/{pathAndQuery}")],
  }),
  app({
    id: "whatsapp",
    name: "WhatsApp",
    category: "Messaging",
    description: "Opens wa.me chat links in WhatsApp.",
    scheme: "whatsapp",
    bundleIdentifier: "net.whatsapp.WhatsApp",
    domains: ["wa.me", "api.whatsapp.com"],
    symbol: "phone.bubble.fill",
    color: "#25D366",
    deepLinks: [{ name: "Chat", example: "whatsapp://send?phone=15551234567" }],
    compatibility: [],
    evidence: [docs("whatsapp://send?phone=&text= opens a chat", "https://faq.whatsapp.com/5913398998672934")],
    contentTypes: ["chat"],
    swaps: [
      path("chat-text", "Chat with a message", "/{phone}?text={text}", "whatsapp://send?phone={phone}&text={text}", { domains: ["wa.me"] }),
      path("chat", "Chat", "/{phone}", "whatsapp://send?phone={phone}", { domains: ["wa.me"] }),
      path("api-send", "api.whatsapp.com/send", "/send?phone={phone}&text={text?}", "whatsapp://send?phone={phone}&text={text}", { domains: ["api.whatsapp.com"] }),
    ],
  }),
  app({
    id: "telegram",
    name: "Telegram",
    category: "Messaging",
    description: "Opens t.me links (users, channels, posts and invites) in Telegram.",
    scheme: "tg",
    bundleIdentifier: "ph.telegra.Telegraph",
    domains: ["t.me", "telegram.me"],
    symbol: "paperplane.fill",
    color: "#229ED9",
    deepLinks: [
      { name: "User or channel", example: "tg://resolve?domain=telegram" },
      { name: "Invite", example: "tg://join?invite=AAAAAAAAAAAAAAAA" },
    ],
    compatibility: [],
    evidence: [docs("tg://resolve?domain=, tg://resolve?domain=&post=, tg://join?invite=", "https://core.telegram.org/api/links")],
    contentTypes: ["user", "channel", "post", "invite"],
    swaps: [
      path("joinchat", "Invite links (joinchat)", "/joinchat/{hash}", "tg://join?invite={hash}"),
      path("plus-invite", "Invite links (+)", "/+{hash}", "tg://join?invite={hash}"),
      path("preview", "Channel previews (/s/)", "/s/{name}", "tg://resolve?domain={name}"),
      path("post", "Posts", "/{name}/{post}", "tg://resolve?domain={name}&post={post}"),
      path("resolve", "Users and channels", "/{name}", "tg://resolve?domain={name}"),
    ],
  }),
];

/** Schemes the iOS app declares in LSApplicationQueriesSchemes (max 50). */
export function catalogueQuerySchemes(): string[] {
  const set = new Set<string>();
  for (const a of CATALOGUE) {
    set.add(a.scheme);
    for (const s of a.extraSchemes) set.add(s);
  }
  return [...set].slice(0, 50);
}
