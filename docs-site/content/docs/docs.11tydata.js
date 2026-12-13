import { gitLastCommitDate, resolveLastUpdated } from '../../src/last-updated.js';

export default {
  layout: 'doc.njk',
  eleventyComputed: {
    lastUpdated: (data) =>
      resolveLastUpdated(
        data,
        () => gitLastCommitDate(data.page.inputPath),
        new Date().toISOString().slice(0, 10),
      ),
  },
};
