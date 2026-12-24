/** A small flag picture (Windows draws no flag emoji), served by the site itself. */
export function Flag(props: { code: string | null; className?: string }) {
  const code = props.code?.toLowerCase() ?? "";
  if (!/^[a-z]{2}$/.test(code)) return null;
  return <img className={props.className} src={`/api/flag/${code}`} alt="" width={20} height={15} loading="lazy" />;
}

export function countryName(code: string | null, lang: string): string {
  if (!code) return "";
  try {
    return new Intl.DisplayNames([lang], { type: "region" }).of(code.toUpperCase()) ?? code;
  } catch {
    return code;
  }
}
