// Site-wide constants. `firstCleanTag` is the first Release whose tarball also carries the
// clean `amazing-hashbrown:<tag>` image name; leave unset until that Release is cut.
export default {
  name: 'amazing-hashbrown',
  tagline:
    'The agent harness built for local models, where you own your data and your agent learns as it works.',
  // Full base URL including the path prefix the deploy builds with (deploy-docs.yml).
  url: 'https://tdkottke.com/amazing-hashbrown',
  repo: 'tkottke90/amazing-hashbrown',
  firstCleanTag: undefined,
};
