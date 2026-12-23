'use strict';
const fs = require('node:fs');

function audioFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true })
    .filter(entry => entry.isFile() && /^(?:yt|sc)_[\w-]+\.(?:m4a|mp3|webm|opus|ogg|aac|wav|flac|mp4|mkv|mka)$/i.test(entry.name))
    .map(entry => entry.name);
}

module.exports = { audioFiles };
