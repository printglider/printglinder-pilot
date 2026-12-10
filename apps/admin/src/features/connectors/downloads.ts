/** The connector's installers, served by the admin itself from public/downloads. One place for every download link. */
export const CONNECTOR_DOWNLOADS = [
  { system: 'Windows', file: '.msi', href: '/downloads/printglider-edge-connector-x86_64.msi' },
  { system: 'Linux', file: '.tar.gz', href: '/downloads/printglider-edge-connector-linux-x86_64.tar.gz' },
] as const;
