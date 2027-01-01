'use strict';

const fs = require('fs');
const path = require('path');

const out = path.join(__dirname, '..', 'dist', 'scripts', 'seed-demo.js');
fs.writeFileSync(out, 'require("./scripts/seed-demo.js");\n');
