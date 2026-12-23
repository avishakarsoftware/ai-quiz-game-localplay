export function isHostAppSurfaceLocation(pathname: string, search: string): boolean {
    if (pathname.startsWith('/revelry/')) return true;
    const params = new URLSearchParams(search);
    return (
        params.get('embed') === '1' ||
        params.has('session_id') ||
        params.has('party_id') ||
        params.has('external_container_id') ||
        params.has('launch_token') ||
        params.has('party_games_token') ||
        params.has('authoring_token')
    );
}
