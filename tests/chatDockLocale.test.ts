import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadLanguage, setLanguage } from '../src/web/i18n.ts';

const fixture = vi.hoisted(() => ({
  status: 'open', me: { id: 'me' },
  chats: [{ peer: 'friend-1', min: false }],
  friends: [{ id: 'friend-1', name: 'Alex {count}', tag: '42', state: 'friend', p: { s: 'online' }, unread: 0, lastAt: 0 }],
  teams: [],
  logs: { 'friend-1': { loaded: true, more: false, msgs: [{ id: 1, from: 'friend-1', kind: 'text', text: 'Testnachricht', at: new Date(2024, 0, 3, 17, 26).getTime() }] } },
}));
vi.mock('../src/web/social/social.ts', () => {
  const noop = () => {};
  return { useSocial: (select: (s: typeof fixture) => unknown) => select(fixture), fullName: (f: { name: string }) => f.name,
    acceptInvite: noop, closeChat: noop, declineInvite: noop, dismissFile: noop, gamesText: noop, importShared: noop,
    inviteFriend: noop, inviteTeamAnalysis: noop, olderMessages: noop, openReport: noop, openSend: noop,
    socialSend: noop, teamKey: (id: string) => `t:${id}`, toggleChat: noop };
});
vi.mock('../src/web/social/FriendsPanel.tsx', () => ({ Avatar: () => null, TeamAvatar: () => null, statusLabel: () => '' }));
vi.mock('../src/web/share/SharePanel.tsx', () => ({ EmojiPicker: () => null }));
vi.mock('../src/web/components/ui.tsx', () => ({ ContextMenu: () => null }));
import { ChatDock } from '../src/web/social/ChatDock.tsx';

afterEach(() => setLanguage('en'));

describe('chat language', () => {
  it('renders the message date and time in German while retaining message text', async () => {
    await loadLanguage('de');
    const html = renderToStaticMarkup(createElement(ChatDock));
    const at = fixture.logs['friend-1'].msgs[0].at;
    const day = new Date(at).toLocaleDateString('de-DE', { day: 'numeric', month: 'short', year: new Date(at).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
    const time = new Date(at).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
    expect(html).toContain(day);
    expect(html).toContain(time);
    expect(html).toContain('Testnachricht');
    expect(html).toContain('Alex {count}');
  });
  it('renders an empty conversation prompt with an unchanged friend name', async () => {
    await loadLanguage('de');
    const messages = fixture.logs['friend-1'].msgs;
    fixture.logs['friend-1'].msgs = [];
    try { expect(renderToStaticMarkup(createElement(ChatDock))).toContain('Schreibe Alex {count} eine Nachricht'); }
    finally { fixture.logs['friend-1'].msgs = messages; }
  });
});
