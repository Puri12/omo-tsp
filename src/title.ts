const SYSTEM_REMINDER = /<system-reminder>[\s\S]*?<\/system-reminder>/g;

/** What omo's own auto-title refuses to name a session from: greetings and empty prompts. */
const GREETING =
   /^(?:hi|hello|hey|yo|thanks|thank you|ok|okay|k|yes|no|yep|nope|안녕|안녕하세요|고마워|고맙습니다|감사|응|네|예)[\s!.?,~]*$/iu;

/** A list, quote or heading marker in front of the first line. */
const MARKER = /^\s*(?:[#>*+`-]+|\d+[.)])\s+/;

const TRAILING = /[\s.!?,;:~]+$/u;

const MAX_CHARS = 48;

/**
 * The tab's name (OSC 2). Without one Tern shows the command that started the pane (`zsh -ic omo`), so an unnamed
 * session is plain `omo`, and one whose first turn still runs already carries the name it is about to get.
 */
export function tabTitle(title: string | undefined, pending: string | undefined): string {
   const name = title || pending;
   return name ? `omo · ${name}` : 'omo';
}

/**
 * A session title made from the first prompt. omo's own auto-title never runs in rpc mode: its extensions write
 * context messages before the session starts, and omo reads any context message as a resumed session and leaves
 * its title alone. Undefined when the prompt should not name a session: a command, a greeting, or nothing to show.
 */
export function autoTitle(prompt: string): string | undefined {
   const first = prompt
      .replace(SYSTEM_REMINDER, '\n')
      .split('\n')
      .map(line => line.replace(MARKER, '').trim())
      .find(line => line && !GREETING.test(line));
   if (!first || first.startsWith('/') || first.startsWith('!')) return undefined;
   const text = first.replace(/\s+/g, ' ').replace(TRAILING, '');
   if (text.length <= MAX_CHARS) return text;
   const cut = text.slice(0, MAX_CHARS - 1);
   const space = cut.lastIndexOf(' ');
   return `${(space > MAX_CHARS / 2 ? cut.slice(0, space) : cut).replace(TRAILING, '')}…`;
}
