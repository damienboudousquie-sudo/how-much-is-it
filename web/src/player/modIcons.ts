/** osu!'s names for the mod pictures of a skin. */
const FILES: Record<string, string> = {
  EZ: "easy", NF: "nofail", HT: "halftime", HR: "hardrock", SD: "suddendeath", PF: "perfect", DT: "doubletime", NC: "nightcore",
  HD: "hidden", FL: "flashlight", SO: "spunout", TD: "touchdevice",
};

export const modIcon = (mod: string): string => `selection-mod-${FILES[mod] ?? mod.toLowerCase()}`;
export const MOD_ICONS = Object.keys(FILES).map(modIcon);
