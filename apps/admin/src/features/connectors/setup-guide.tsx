import { OrderFlow } from '@/components/art/scenes';
import { PAIRING_CODE_MINUTES } from './connector-rules';

/** The five steps to get a location printing, as the shop does them. Steps 1 and 3 happen on the shop's PC. */
const STEPS = [
  { title: 'Download', text: 'On a shop PC that stays on, get the connector for Windows or Linux.' },
  { title: 'Add connector', text: `Choose its location and copy its pairing code. It lasts ${PAIRING_CODE_MINUTES} minutes.` },
  { title: 'Install', text: 'Run the installer on that PC and paste the code. It starts with the PC.' },
  { title: 'Find printers', text: 'When it shows Online, find the printers on its network and add them.' },
  { title: 'Print a test', text: 'Open each printer and print a test page.' },
] as const;

/** How an order travels, then the five setup steps: on the page while a location is being set up, else in a dialog. */
export function SetupGuide() {
  return (
    <div className="grid gap-6">
      <OrderFlow />
      <ol className="grid gap-5 sm:grid-cols-2 lg:grid-cols-5">
        {STEPS.map((step, i) => (
          <li key={step.title} className="text-ink-soft grid content-start gap-1.5 text-sm">
            <strong className="text-foreground flex items-center gap-2">
              <span className="bg-primary text-primary-foreground grid size-6 place-items-center rounded-full text-[13px]">{i + 1}</span>
              {step.title}
            </strong>
            {step.text}
          </li>
        ))}
      </ol>
    </div>
  );
}
