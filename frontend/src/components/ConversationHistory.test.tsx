import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { ConversationHistory } from './ConversationHistory';

it('renders the conversation history with roles, timestamps and search', () => {
  const html = renderToStaticMarkup(
    <ConversationHistory
      lines={[
        { role: 'user', text: 'Set a timer for 10 minutes', at: 1_700_000_000_000 },
        { role: 'ultron', text: 'Timer set for 10 minutes.', at: 1_700_000_001_000 },
        { role: 'system', text: 'Memory updated' },
      ]}
    />,
  );
  expect(html).toContain('Conversation history');
  expect(html).toContain('3 messages');
  expect(html).toContain('Set a timer for 10 minutes');
  expect(html).toContain('Timer set for 10 minutes.');
  expect(html).toContain('Memory updated');
  expect(html).toContain('You');
  expect(html).toContain('Dexter');
  expect(html).toContain('<time');
  expect(html).toContain('placeholder="Search conversation"');
  expect(html).toContain('aria-label="Search conversation"');
});

it('shows a helpful empty state when there are no messages yet', () => {
  const html = renderToStaticMarkup(<ConversationHistory lines={[]} />);
  expect(html).toContain('0 messages');
  expect(html).toContain('Your conversations with Dexter will appear here.');
  expect(html).not.toContain('<ol');
});
