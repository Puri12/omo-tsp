import { DynamicBorder, type ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { Text } from '@earendil-works/pi-tui';

const border = new DynamicBorder((text: string) => new Text(text));

export default function (pi: ExtensionAPI): void {
   pi.on('session_start', () => border);
   pi.registerCommand('flavor', {
      description: 'Pick a flavor',
      getArgumentCompletions: (prefix: string) =>
         ['vanilla', 'mint', 'mango'].filter(flavor => flavor.startsWith(prefix)).map(flavor => ({ value: flavor, label: flavor, description: `${flavor} flavor` })),
      handler: async () => undefined,
   });
   pi.registerCommand('plain', { handler: async () => undefined });
}
