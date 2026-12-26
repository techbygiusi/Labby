/*
 * Credentials module: password safe view over the credentials stored in
 * Labby resources. Reading needs credentials:read and a source that Labby
 * trusts; without them the view shows the reason. Editing additionally needs inventory:write + credentials:write.
 */

export default {
  id: 'credentials',
  name: 'Credentials',
  description: 'Search, reveal and copy the credentials stored in Labby. Edit them when the key may write.',
  scopes: { required: ['inventory:read', 'credentials:read'], optional: ['inventory:write', 'credentials:write'] },

  /** Older Labby versions give no reason: the tab stays hidden without access. */
  available: (inventory) => inventory?.credentials === 'included' || Boolean(inventory?.credentialsReason),

  popup: () => import('./popup.js'),
};
