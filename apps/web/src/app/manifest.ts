import type { MetadataRoute } from 'next';

/** Installable member app ("Add to Home Screen"). Staff use the same origin in the browser. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'FitManager',
    short_name: 'FitManager',
    description: 'Your gym membership, check-in code and messages.',
    id: '/me',
    start_url: '/me',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#f5f6f8',
    theme_color: '#14181d',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
