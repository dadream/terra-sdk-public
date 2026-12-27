# Terra SDK 0.2.0 lightweight sources

Build with CMake 3.16+, Emscripten 3.1.5, Node.js 24, Acorn 8 and Terser 5.
The JavaScript build requires acorn and terser in the Node module search path.
The generated SDK has no runtime npm dependencies.

    emcmake cmake -S . -B build -DCMAKE_BUILD_TYPE=Release
    cmake --build build --target terra_batch
    node scripts/stage_lightweight_sdk.js build/adapters/wasm/lightweight/terra_batch.wasm dist
    cd dist/current/web
    npm pack --offline --ignore-scripts

Start with [the integration guide](docs/public/QUICKSTART.md).
See examples/browser/README.md for the Web API.
See sources.json for build inputs and SHA-256 hashes.
