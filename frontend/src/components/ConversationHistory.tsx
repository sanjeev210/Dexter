import { useState } from 'react';
import { Search } from 'lucide-react';
import { filterHistory, type PhoneLine } from '../lib/phoneUi';

/**
 * Conversation history shared by the HUD's History sheet and Settings: same real
 * lines the voice pipeline keeps, searchable, with roles and timestamps (when known).
 */
const ROLE_NAME: Record<PhoneLine['role'], string> = { user: 'You', ultron: 'Dexter', system: 'System' };

function clock(at: number): string {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function ConversationHistory({ lines }: { lines: readonly PhoneLine[] }) {
  const [query, setQuery] = useState('');
  const shown = filterHistory(lines, query);
  const total = lines.length;
  return (
    <section className="ch" aria-label="Conversation history">
      <style>{CSS}</style>
      <header className="ch-head">
        <div className="ch-titles">
          <h3 className="ch-title">Conversation history</h3>
          <p className="ch-count" role="status">
            {shown.length === total ? `${total} messages` : `${shown.length} of ${total} messages`}
          </p>
        </div>
        <label className="ch-search">
          <Search size={18} aria-hidden />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search conversation"
            aria-label="Search conversation"
            autoComplete="off"
            enterKeyHint="search"
          />
        </label>
      </header>
      {shown.length ? (
        <ol className="ch-list">
          {shown.map((line, i) => {
            const at = typeof line.at === 'number' && Number.isFinite(line.at) ? line.at : null;
            return (
              <li key={i} className={`ch-item ch-${line.role}`}>
                <div className="ch-meta">
                  <span className="ch-role">{ROLE_NAME[line.role] ?? line.role}</span>
                  {at !== null && <time dateTime={new Date(at).toISOString()}>{clock(at)}</time>}
                </div>
                <p className="ch-text">{line.text || '···'}</p>
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="ch-empty">
          {total === 0 ? 'Your conversations with Dexter will appear here.' : 'No messages match your search.'}
        </p>
      )}
    </section>
  );
}

const CSS = `
.ch{flex:1;min-height:0;display:flex;flex-direction:column;gap:14px;width:100%}
.ch-head{flex:none;display:flex;flex-direction:column;gap:10px}
.ch-titles{display:flex;align-items:baseline;justify-content:space-between;gap:12px}
.ch-title{margin:0;font:500 18px/1.25 "Geist Variable",sans-serif;letter-spacing:-.01em;color:var(--text)}
.ch-count{margin:0;font-size:13px;color:var(--muted);font-variant-numeric:tabular-nums}
.ch-search{display:flex;align-items:center;gap:10px;height:48px;padding:0 14px;border:1px solid var(--edge);border-radius:16px;background:var(--surface);color:var(--muted);transition:border-color .2s,box-shadow .2s}
.ch-search:focus-within{border-color:color-mix(in srgb,var(--acc) 70%,transparent);box-shadow:0 0 0 3px color-mix(in srgb,var(--acc) 16%,transparent)}
.ch-search svg{flex:none}
.ch-search input{flex:1;min-width:0;height:100%;padding:0;border:0;background:none;color:var(--text);font:400 16px "Geist Variable",sans-serif;outline:none!important}
.ch-search input::placeholder{color:var(--muted);opacity:1}
.ch-list{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;display:flex;flex-direction:column;gap:10px;margin:0;padding:0 2px 8px;list-style:none;scrollbar-width:none}
.ch-list::-webkit-scrollbar{display:none}
.ch-item{flex:none;display:flex;flex-direction:column;gap:4px;padding:12px 14px;border:1px solid var(--edge);border-radius:18px;background:var(--surface);overflow-wrap:anywhere}
.ch-item.ch-user{align-self:flex-end;max-width:88%;border-color:color-mix(in srgb,var(--acc) 34%,var(--edge));background:color-mix(in srgb,var(--acc) 15%,var(--surface))}
.ch-item.ch-ultron{align-self:flex-start;max-width:92%}
.ch-item.ch-system{align-self:center;max-width:100%;padding:8px 14px;border-style:dashed;background:none;text-align:center}
.ch-meta{display:flex;align-items:center;justify-content:space-between;gap:12px;font-size:12px;line-height:1.2}
.ch-role{font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}
.ch-user .ch-role{color:color-mix(in srgb,var(--acc) 74%,var(--text))}
.ch-ultron .ch-role{color:color-mix(in srgb,var(--warm) 64%,var(--text))}
.ch-meta time{flex:none;color:var(--muted);font-variant-numeric:tabular-nums}
.ch-text{margin:0;font-size:15px;line-height:1.48;color:var(--text);white-space:pre-wrap}
.ch-system .ch-text{font-size:13px;color:var(--muted)}
.ch-empty{margin:auto;padding:24px 12px;max-width:30ch;text-align:center;font-size:15px;line-height:1.5;color:var(--muted)}
`;
export const HISTORY_CSS = CSS;
