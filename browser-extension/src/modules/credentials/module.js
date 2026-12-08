/*
 * Credentials module: password safe view over the credentials stored in
 * Labby resources. Visible only when the API key has credentials:read.
 * Editing additionally needs inventory:write + credentials:write.
 */

export default {
  id: 'credentials',
  name: 'Credentials',
  description: 'Search, reveal and copy the credentials stored in Labby. Edit them when the key may write.',
  scopes: { required: ['inventory:read', 'credentials:read'], optional: ['inventory:write', 'credentials:write'] },

  /** Tab only appears when Labby actually returned credentials for this key. */
  available: (inventory) => inventory?.credentials === 'included',

  popup: () => import('./popup.js'),
};
