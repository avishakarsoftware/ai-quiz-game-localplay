import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, vi } from 'vitest';
import { isHostAppSurfaceLocation } from '../utils/hostAppMode';
import { filterGameModesForCatalog } from '../gameModes';
import LobbyScreen from '../components/organizer/LobbyScreen';
import PartyHubPage from '../pages/PartyHubPage';

const originalScrollIntoView = Element.prototype.scrollIntoView;

function mockScrollIntoView() {
    const scrollIntoView = vi.fn();
    Object.defineProperty(Element.prototype, 'scrollIntoView', {
        configurable: true,
        value: scrollIntoView,
    });
    return scrollIntoView;
}

describe('host-app mode filtering', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        if (originalScrollIntoView) {
            Object.defineProperty(Element.prototype, 'scrollIntoView', {
                configurable: true,
                value: originalScrollIntoView,
            });
        } else {
            delete (Element.prototype as unknown as { scrollIntoView?: unknown }).scrollIntoView;
        }
    });

    it('hides standalone chrome for Revelry-launched surfaces', () => {
        expect(isHostAppSurfaceLocation('/revelry/games', '')).toBe(true);
        expect(isHostAppSurfaceLocation('/organizer', '?embed=1&launch_token=abc')).toBe(true);
        expect(isHostAppSurfaceLocation('/join', '?launch_token=abc')).toBe(true);
        expect(isHostAppSurfaceLocation('/join', '?room=ROOM42&embed=1')).toBe(true);
        expect(isHostAppSurfaceLocation('/spectator', '?embed=1')).toBe(true);
        expect(isHostAppSurfaceLocation('/organizer', '')).toBe(false);
    });

    it.each(['/join', '/join/ROOM42', '/organizer', '/spectate'])('keeps the managed shell after launch-token consumption on %s', (path) => {
        expect(isHostAppSurfaceLocation(path, '?session_id=managed-1&party_id=party-1')).toBe(true);
        expect(isHostAppSurfaceLocation(path, '?session_id=managed-1')).toBe(true);
    });

    it.each(['/join', '/join/ROOM42', '/organizer'])('leaves legacy standalone entry unchanged on %s', (path) => {
        expect(isHostAppSurfaceLocation(path, '')).toBe(false);
        expect(isHostAppSurfaceLocation(path, '?room=ROOM42')).toBe(false);
    });

    it.each(['/join', '/join/ROOM42', '/organizer'])('hides standalone chrome for explicit party scope on %s', (path) => {
        for (const query of ['?party_id=party-1', '?party_id=', '?external_container_id=party-1', '?external_container_id=']) {
            expect(isHostAppSurfaceLocation(path, query)).toBe(true);
        }
    });

    it('only exposes launchable catalog games in host-app menus', () => {
        const modes = filterGameModesForCatalog([
            { id: 'quiz', launchable: true },
            { id: 'wmlt', launchable: true },
            { id: 'drawing', launchable: true },
            { id: 'rebus', launchable: false },
        ]);

        expect(modes.map((mode) => mode.id)).toEqual(['quiz', 'wmlt', 'drawing']);
    });

    it('does not apply a stale start-link game type to the next game selected in the hub', async () => {
        window.history.pushState({}, '', '/revelry/games?party_games_token=party-token&start_content_id=missing&game_type=quiz');
        const fetchMock = vi.fn()
            .mockResolvedValueOnce(Response.json({
                launch_context: { capabilities: ['operate_game'] },
                workspace: { prepared_content: [], catalog: [{ id: 'chit_pull', game_type: 'chit_pull', title: 'Random Chit', launchable: true, can_quick_start: true }] },
            }))
            .mockResolvedValueOnce(new Response('unavailable', { status: 503 }));
        vi.stubGlobal('fetch', fetchMock);
        render(<PartyHubPage />);

        await screen.findByText('That saved game was not found for this party.');
        fireEvent.click(screen.getByRole('button', { name: 'Start now' }));
        await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
        const request = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
        expect(JSON.parse(String(request[1].body)).game_type).toBe('chit_pull');
    });

    it('rejects an auto-start link whose game type disagrees with its saved content', async () => {
        window.history.pushState({}, '', '/revelry/games?party_games_token=party-token&start_content_id=saved-1&game_type=quiz');
        const fetchMock = vi.fn().mockResolvedValue(Response.json({
            launch_context: { capabilities: ['operate_game'] },
            workspace: {
                prepared_content: [{ localplay_content_id: 'saved-1', game_type: 'drawing', title: 'Saved Drawing', status: 'ready' }],
                catalog: [{ id: 'drawing', game_type: 'drawing', title: 'Drawing', launchable: true }],
            },
        }));
        vi.stubGlobal('fetch', fetchMock);
        render(<PartyHubPage />);

        await screen.findByText('That saved game does not match this start link. Choose a game below.');
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('hides raw standalone share UX in host-app lobby mode', () => {
        render(
            <LobbyScreen
                roomCode="ABCD12"
                joinUrl="https://gamesapi-gamma.revelryapp.me/join/ABCD12"
                playerCount={0}
                players={[]}
                locked={false}
                onStartGame={() => {}}
                onToggleLock={() => {}}
                hostAppMode
            />,
        );

        expect(screen.queryByRole('button', { name: /share link/i })).not.toBeInTheDocument();
        expect(screen.queryByText(/gamesapi-gamma\.revelryapp\.me/)).not.toBeInTheDocument();
        expect(screen.getByText(/players can join from revelry/i)).toBeInTheDocument();
    });

    it('renders and copies a Revelry-owned join affordance in host-app lobby mode when provided', async () => {
        const writeText = vi.fn().mockResolvedValue(undefined);
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: { writeText },
        });

        render(
            <LobbyScreen
                roomCode="ABCD12"
                joinUrl="https://gamesapi-gamma.revelryapp.me/join/ABCD12"
                hostAppJoinUrl="https://app.revelryapp.me/party/party-1/games/join"
                hostAppJoinLabel="Scan to join Ava's Birthday"
                playerCount={0}
                players={[]}
                locked={false}
                onStartGame={() => {}}
                onToggleLock={() => {}}
                hostAppMode
            />,
        );

        expect(screen.getByText(/scan to join ava's birthday/i)).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /share link/i })).not.toBeInTheDocument();
        expect(screen.queryByText(/gamesapi-gamma\.revelryapp\.me/)).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: /copy join link/i }));
        await waitFor(() => {
            expect(writeText).toHaveBeenCalledWith('https://app.revelryapp.me/party/party-1/games/join');
        });
    });

    it('renders party hub creation options from the host-app catalog', async () => {
        window.history.pushState({}, '', '/revelry/games?party_games_token=party-token');
        const fetchMock = vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({
                launch_context: {
                    capabilities: ['author_content', 'operate_game'],
                    external_container_title: 'Ava Birthday',
                },
                workspace: {
                    active_session: null,
                    prepared_content: [
                        {
                            localplay_content_id: 'quiz-pack-1',
                            game_type: 'quiz',
                            title: 'Saved Quiz',
                            status: 'ready',
                            question_count: 4,
                        },
                    ],
                    catalog: [
                        {
                            id: 'quiz',
                            game_type: 'quiz',
                            title: 'AI Quiz',
                            description: 'Trivia',
                            launchable: true,
                            can_create_content: true,
                            can_quick_start: true,
                            creation_modes: ['manual', 'ai'],
                            embedded_authoring_supported: true,
                        },
                        {
                            id: 'wmlt',
                            game_type: 'wmlt',
                            title: 'Most Likely To',
                            description: 'Vote',
                            launchable: true,
                            can_create_content: true,
                            can_edit_content: true,
                            supports_ai_generation: true,
                            creation_modes: ['template', 'manual', 'ai'],
                        },
                        {
                            id: 'drawing',
                            game_type: 'drawing',
                            title: 'Drawing Game',
                            description: 'Draw',
                            launchable: true,
                            can_create_content: true,
                            can_edit_content: true,
                            supports_ai_generation: true,
                            creation_modes: ['template', 'manual', 'ai'],
                        },
                        {
                            id: 'housie',
                            game_type: 'housie',
                            title: 'Housie',
                            description: 'Numbers',
                            launchable: true,
                            can_create_content: true,
                            can_edit_content: true,
                            can_quick_start: true,
                            creation_modes: ['manual', 'template'],
                        },
                        {
                            id: 'caption_contest',
                            game_type: 'caption_contest',
                            title: 'Caption Contest',
                            description: 'Captions',
                            launchable: true,
                            can_quick_start: true,
                        },
                        {
                            id: 'rebus',
                            game_type: 'rebus',
                            title: 'Rebus Rush',
                            launchable: false,
                        },
                    ],
                },
            }),
        });
        vi.stubGlobal('fetch', fetchMock);

        render(<PartyHubPage />);

        expect(await screen.findByRole('heading', { name: /create a game/i })).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: /saved games/i })).toBeInTheDocument();
        expect(screen.getByText('AI Quiz')).toBeInTheDocument();
        expect(screen.getByText('Most Likely To')).toBeInTheDocument();
        expect(screen.getByText('Drawing Game')).toBeInTheDocument();
        expect(screen.getByText('Housie')).toBeInTheDocument();
        expect(screen.queryByText('Rebus Rush')).not.toBeInTheDocument();
        expect(screen.getByText('Saved Quiz')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /create quiz/i })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /set up round/i })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /set up drawing/i })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /set up housie/i })).toBeInTheDocument();
        expect(screen.getByText(/write your own or use ai/i)).toBeInTheDocument();
        expect(screen.getAllByText(/ready-made or ai prompts/i)).toHaveLength(2);
        expect(screen.queryByText(/manual \/ ai/i)).not.toBeInTheDocument();
        expect(screen.queryByText(/^template$/i)).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Most Popular' }));
        expect(screen.getByText('AI Quiz')).toBeInTheDocument();
        expect(screen.getByText('Most Likely To')).toBeInTheDocument();
        expect(screen.getByText('Drawing Game')).toBeInTheDocument();
        expect(screen.getByText('Housie')).toBeInTheDocument();
        expect(screen.queryByText('Caption Contest')).not.toBeInTheDocument();
    });

    it('renders guest party hub as active-game join/watch without host creation controls', async () => {
        window.history.pushState({}, '', '/revelry/games?party_games_token=guest-token');
        const fetchMock = vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({
                launch_context: {
                    capabilities: [],
                    external_container_title: 'Ava Birthday',
                },
                workspace: {
                    active_session: {
                        session_id: 'lp-active',
                        room_code: 'TVJVNA',
                        status: 'lobby',
                        joinable: true,
                        launch_routes: {
                            player: { path: '/sessions/lp-active/join' },
                            spectator: { path: '/sessions/lp-active/spectate' },
                        },
                        feed_card: { title: 'Christmas Quiz' },
                    },
                    prepared_content: [{ localplay_content_id: 'saved-1', game_type: 'quiz', title: 'Saved Quiz', status: 'ready' }],
                    catalog: [{ id: 'quiz', game_type: 'quiz', title: 'AI Quiz', launchable: true, can_create_content: true }],
                },
            }),
        });
        vi.stubGlobal('fetch', fetchMock);

        render(<PartyHubPage />);

        expect(await screen.findByRole('heading', { name: /game in progress/i })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /join to play/i })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /join to watch/i })).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: /create a game/i })).not.toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: /saved games/i })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /create quiz/i })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /host game/i })).not.toBeInTheDocument();
    });

    it('mints a fresh launch token before opening an active host-app game', async () => {
        window.history.pushState({}, '', '/revelry/games?party_games_token=party-token');
        const fetchMock = vi.fn()
            .mockResolvedValueOnce({
                ok: true,
                json: async () => ({
                    launch_context: {
                        capabilities: ['manage_games', 'operate_game'],
                        external_container_title: 'Ava Birthday',
                    },
                    workspace: {
                        active_session: {
                            session_id: 'lp-active',
                            room_code: 'TVJVNA',
                            status: 'lobby',
                            joinable: true,
                            launch_routes: {
                                organizer: { path: '/sessions/lp-active/organizer' },
                            },
                            feed_card: { title: 'Christmas Quiz' },
                        },
                        prepared_content: [],
                        catalog: [],
                    },
                }),
            })
            .mockResolvedValueOnce({
                ok: true,
                json: async () => ({
                    launch_url: '/organizer?session_id=lp-active&launch_token=fresh-token&embed=1',
                }),
            });
        vi.stubGlobal('fetch', fetchMock);

        const originalLocation = window.location;
        const locationMock = { ...window.location, href: 'http://localhost/revelry/games?party_games_token=party-token' };
        Object.defineProperty(window, 'location', {
            configurable: true,
            value: locationMock,
        });

        render(<PartyHubPage />);

        fireEvent.click(await screen.findByRole('button', { name: /host game/i }));

        await waitFor(() => {
            expect(fetchMock).toHaveBeenCalledTimes(2);
        });
        expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({
            party_games_token: 'party-token',
            session_id: 'lp-active',
            scope: 'organizer',
            route: 'organizer',
            embed: true,
        });
        expect(window.location.href).toBe('/organizer?session_id=lp-active&launch_token=fresh-token&embed=1');

        Object.defineProperty(window, 'location', {
            configurable: true,
            value: originalLocation,
        });
    });

    it('renders a clear guest waiting state when no game is active', async () => {
        window.history.pushState({}, '', '/revelry/games?party_games_token=guest-token');
        const fetchMock = vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({
                launch_context: {
                    capabilities: [],
                    external_container_title: 'Ava Birthday',
                },
                workspace: {
                    active_session: null,
                    prepared_content: [{ localplay_content_id: 'saved-1', game_type: 'quiz', title: 'Saved Quiz', status: 'ready' }],
                    catalog: [{ id: 'quiz', game_type: 'quiz', title: 'AI Quiz', launchable: true, can_create_content: true }],
                },
            }),
        });
        vi.stubGlobal('fetch', fetchMock);

        render(<PartyHubPage />);

        expect(await screen.findByRole('heading', { name: /waiting for the host to start a game/i })).toBeInTheDocument();
        expect(screen.getByText(/when a game starts, you will be able to join or watch from here/i)).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: /create a game/i })).not.toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: /saved games/i })).not.toBeInTheDocument();
        expect(screen.queryByText('Saved Quiz')).not.toBeInTheDocument();
    });

    it('opens new quiz authoring from catalog without using a saved game id', async () => {
        window.history.pushState({}, '', '/revelry/games?party_games_token=party-token');
        const fetchMock = vi.fn()
            .mockResolvedValueOnce({
                ok: true,
                json: async () => ({
                    launch_context: {
                        capabilities: ['author_content', 'operate_game'],
                        external_container_title: 'Ava Birthday',
                    },
                    workspace: {
                        active_session: null,
                        prepared_content: [{ localplay_content_id: 'saved-1', game_type: 'quiz', title: 'Saved Quiz', status: 'ready' }],
                        catalog: [{
                            id: 'quiz',
                            game_type: 'quiz',
                            title: 'AI Quiz',
                            launchable: true,
                            can_create_content: true,
                            creation_modes: ['manual'],
                            embedded_authoring_supported: true,
                        }],
                    },
                }),
            })
            .mockResolvedValueOnce({
                ok: true,
                json: async () => ({ authoring_url: '/revelry/author?authoring_token=abc' }),
            });
        vi.stubGlobal('fetch', fetchMock);

        render(<PartyHubPage />);

        fireEvent.click(await screen.findByRole('button', { name: /create quiz/i }));

        await waitFor(() => {
            expect(fetchMock).toHaveBeenCalledTimes(2);
        });
        expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({
            party_games_token: 'party-token',
            game_type: 'quiz',
            mode: 'create',
        });
    });

    it('sets up and saves catalog games before starting them', async () => {
        const scrollIntoView = mockScrollIntoView();
        window.history.pushState({}, '', '/revelry/games?party_games_token=party-token');
        const fetchMock = vi.fn()
            .mockResolvedValueOnce({
                ok: true,
                json: async () => ({
                    launch_context: {
                        capabilities: ['author_content', 'operate_game'],
                        external_container_title: 'Ava Birthday',
                    },
                    workspace: {
                        active_session: null,
                        prepared_content: [],
                        catalog: [{
                            id: 'drawing',
                            game_type: 'drawing',
                            title: 'Drawing Game',
                            launchable: true,
                            can_create_content: true,
                            can_edit_content: true,
                            supports_ai_generation: true,
                            creation_modes: ['template', 'manual', 'ai'],
                            config_schema: { time_limit: { default: 30 } },
                        }],
                    },
                }),
            })
            .mockResolvedValueOnce({
                ok: true,
                json: async () => ({
                    localplay_content_id: 'drawing-content-1',
                    content: { localplay_content_id: 'drawing-content-1', game_type: 'drawing', title: 'Drawing Game', time_limit: 30 },
                    workspace: { active_session: null, prepared_content: [], catalog: [] },
                }),
            })
            .mockResolvedValueOnce({
                ok: true,
                json: async () => ({ launch_url: '/organizer?session_id=lp_1&launch_token=abc' }),
            });
        vi.stubGlobal('fetch', fetchMock);

        render(<PartyHubPage />);

        fireEvent.click(await screen.findByRole('button', { name: /set up drawing/i }));
        expect(await screen.findByRole('heading', { name: /set up drawing game/i })).toBeInTheDocument();
        await waitFor(() => {
            expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' });
        });
        fireEvent.click(screen.getByRole('button', { name: /save and start/i }));

        await waitFor(() => {
            expect(fetchMock).toHaveBeenCalledTimes(3);
        });
        expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toMatchObject({
            party_games_token: 'party-token',
            game_type: 'drawing',
            title: 'Drawing Game',
            content_payload: {
                time_limit: 30,
            },
        });
        expect(JSON.parse(fetchMock.mock.calls[2][1].body)).toMatchObject({
            party_games_token: 'party-token',
            content_id: 'drawing-content-1',
            game_type: 'drawing',
        });
    });

    it('generates AI prompts for party hub Drawing setup before saving', async () => {
        const scrollIntoView = mockScrollIntoView();
        window.history.pushState({}, '', '/revelry/games?party_games_token=party-token');
        const fetchMock = vi.fn()
            .mockResolvedValueOnce({
                ok: true,
                json: async () => ({
                    launch_context: {
                        capabilities: ['author_content', 'operate_game'],
                        external_container_title: 'Christmas Bash',
                    },
                    workspace: {
                        active_session: null,
                        prepared_content: [],
                        catalog: [{
                            id: 'drawing',
                            game_type: 'drawing',
                            title: 'Drawing Game',
                            launchable: true,
                            can_create_content: true,
                            can_edit_content: true,
                            supports_ai_generation: true,
                            creation_modes: ['template', 'manual', 'ai'],
                            config_schema: { time_limit: { default: 30 } },
                        }],
                    },
                }),
            })
            .mockResolvedValueOnce({
                ok: true,
                json: async () => ({
                    game_type: 'drawing',
                    content_payload: {
                        game: {
                            game_title: 'Christmas Drawing Game',
                            prompts: [
                                { id: 1, text: 'Santa hat', aliases: [] },
                                { id: 2, text: 'Snow globe', aliases: [] },
                            ],
                        },
                    },
                }),
            });
        vi.stubGlobal('fetch', fetchMock);

        render(<PartyHubPage />);

        fireEvent.click(await screen.findByRole('button', { name: /set up drawing/i }));
        expect(await screen.findByRole('heading', { name: /set up drawing game/i })).toBeInTheDocument();
        expect(screen.getByText(/generate prompts with ai/i)).toBeInTheDocument();
        await waitFor(() => {
            expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' });
        });
        scrollIntoView.mockClear();
        fireEvent.click(screen.getByRole('button', { name: /generate prompts/i }));

        await waitFor(() => {
            expect(fetchMock).toHaveBeenCalledTimes(2);
        });
        expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toMatchObject({
            party_games_token: 'party-token',
            game_type: 'drawing',
            prompt: 'Christmas Bash Drawing Game',
            difficulty: 'medium',
            num_prompts: 10,
        });
        const promptsBox = screen.getByLabelText(/drawing prompts/i) as HTMLTextAreaElement;
        await waitFor(() => {
            expect(promptsBox.value).toContain('Santa hat');
            expect(promptsBox.value).toContain('Snow globe');
        });
        await waitFor(() => {
            expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' });
        });
    });

    it('opens Party Quests setup and saves an editable prepared deck', async () => {
        window.history.pushState({}, '', '/revelry/games?party_games_token=party-token');
        const fetchMock = vi.fn()
            .mockResolvedValueOnce({
                ok: true,
                json: async () => ({
                    launch_context: {
                        capabilities: ['author_content', 'operate_game'],
                        external_container_title: 'Camp Weekend',
                    },
                    workspace: {
                        active_session: null,
                        prepared_content: [],
                        catalog: [{
                            id: 'party_quests',
                            game_type: 'party_quests',
                            title: 'Party Quests',
                            description: 'Ambient party missions',
                            launchable: true,
                            can_create_content: true,
                            can_edit_content: true,
                            supports_ai_generation: true,
                            embedded_authoring_supported: true,
                            creation_modes: ['template', 'manual', 'ai'],
                        }],
                    },
                }),
            })
            .mockResolvedValueOnce({
                ok: true,
                json: async () => ({
                    content: { localplay_content_id: 'quests-1', game_type: 'party_quests', title: 'Camp Weekend Quests' },
                    workspace: { active_session: null, prepared_content: [], catalog: [] },
                }),
            });
        vi.stubGlobal('fetch', fetchMock);

        render(<PartyHubPage />);

        fireEvent.click(await screen.findByRole('button', { name: /set up party quests/i }));
        expect(screen.getByRole('heading', { name: 'Party Quests' })).toBeInTheDocument();
        expect((screen.getByLabelText('Quest 1') as HTMLTextAreaElement).value).toBeTruthy();
        fireEvent.change(screen.getByLabelText('Quest 1'), { target: { value: 'Meet someone who has rafted before.' } });
        fireEvent.click(screen.getByRole('button', { name: 'Save Party Quests' }));

        await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
        const body = JSON.parse(fetchMock.mock.calls[1][1].body);
        expect(body).toMatchObject({
            party_games_token: 'party-token',
            game_type: 'party_quests',
            title: 'Camp Weekend Quests',
            status: 'ready',
        });
        expect(body.content_payload.game.quests[0].display).toBe('Meet someone who has rafted before.');
        expect(body.content_payload.game.quests_per_player).toBeLessThanOrEqual(body.content_payload.game.quests.length);
    });

    it('cancels an active host-app game from the party hub', async () => {
        window.history.pushState({}, '', '/revelry/games?party_games_token=party-token');
        vi.stubGlobal('confirm', vi.fn(() => true));
        const fetchMock = vi.fn()
            .mockResolvedValueOnce({
                ok: true,
                json: async () => ({
                    launch_context: {
                        capabilities: ['manage_games', 'operate_game'],
                        external_container_title: 'Camp Weekend',
                    },
                    workspace: {
                        active_session: {
                            session_id: 'lp-active',
                            room_code: 'QUEST1',
                            status: 'active',
                            joinable: false,
                            game_type: 'party_quests',
                            feed_card: { title: 'Camp Weekend Quests' },
                        },
                        prepared_content: [],
                        catalog: [],
                    },
                }),
            })
            .mockResolvedValueOnce({
                ok: true,
                json: async () => ({
                    session: { session_id: 'lp-active', status: 'cancelled', joinable: false },
                    workspace: { active_session: null, prepared_content: [], catalog: [] },
                }),
            });
        vi.stubGlobal('fetch', fetchMock);

        render(<PartyHubPage />);

        fireEvent.click(await screen.findByRole('button', { name: 'Cancel game' }));

        await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
        expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({
            party_games_token: 'party-token',
            session_id: 'lp-active',
            reason: 'host_cancelled',
        });
        await waitFor(() => expect(screen.queryByRole('heading', { name: /game in progress/i })).not.toBeInTheDocument());
    });
});
