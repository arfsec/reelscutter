/**
 * Copyright 2018 Google Inc. All Rights Reserved.
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *     http://www.apache.org/licenses/LICENSE-2.0
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// If the loader is already loaded, just stop.
if (!self.define) {
  let registry = {};

  // Used for `eval` and `importScripts` where we can't get script URL by other means.
  // In both cases, it's safe to use a global var because those functions are synchronous.
  let nextDefineUri;

  const singleRequire = (uri, parentUri) => {
    uri = new URL(uri + ".js", parentUri).href;
    return registry[uri] || (
      
        new Promise(resolve => {
          if ("document" in self) {
            const script = document.createElement("script");
            script.src = uri;
            script.onload = resolve;
            document.head.appendChild(script);
          } else {
            nextDefineUri = uri;
            importScripts(uri);
            resolve();
          }
        })
      
      .then(() => {
        let promise = registry[uri];
        if (!promise) {
          throw new Error(`Module ${uri} didn’t register its module`);
        }
        return promise;
      })
    );
  };

  self.define = (depsNames, factory) => {
    const uri = nextDefineUri || ("document" in self ? document.currentScript.src : "") || location.href;
    if (registry[uri]) {
      // Module is already loading or loaded.
      return;
    }
    let exports = {};
    const require = depUri => singleRequire(depUri, uri);
    const specialDeps = {
      module: { uri },
      exports,
      require
    };
    registry[uri] = Promise.all(depsNames.map(
      depName => specialDeps[depName] || require(depName)
    )).then(deps => {
      factory(...deps);
      return exports;
    });
  };
}
define(['./workbox-7e5eb42b'], (function (workbox) { 'use strict';

  self.skipWaiting();
  workbox.clientsClaim();
  /**
   * The precacheAndRoute() method efficiently caches and responds to
   * requests for URLs in the manifest.
   * See https://goo.gl/S9QRab
   */
  workbox.precacheAndRoute([{
    "url": "registerSW.js",
    "revision": "1872c500de691dce40960bb85481de07"
  }, {
    "url": "pwa-maskable-512x512.png",
    "revision": "867566dd24cc439d02c23acfef2afdef"
  }, {
    "url": "pwa-512x512.png",
    "revision": "e0e240c01474989f5729a02006196e9e"
  }, {
    "url": "pwa-192x192.png",
    "revision": "976c6b8fb0c04345b76e88af7ad07bf9"
  }, {
    "url": "index.html",
    "revision": "3833fbc0c2a7339207a54793e0b3ce42"
  }, {
    "url": "icon.svg",
    "revision": "28f086c8ce759d6e09d7c8f36626f7fa"
  }, {
    "url": "apple-touch-icon.png",
    "revision": "0571d8b83dc29bcbbea3b7e650d45e6d"
  }, {
    "url": "assets/web-Dyn7pc0k.js",
    "revision": null
  }, {
    "url": "assets/web-C7nvNX8o.js",
    "revision": null
  }, {
    "url": "assets/index-ekmzZ0DE.css",
    "revision": null
  }, {
    "url": "assets/index-IYtgfSf8.js",
    "revision": null
  }, {
    "url": "apple-touch-icon.png",
    "revision": "0571d8b83dc29bcbbea3b7e650d45e6d"
  }, {
    "url": "icon.svg",
    "revision": "28f086c8ce759d6e09d7c8f36626f7fa"
  }, {
    "url": "pwa-192x192.png",
    "revision": "976c6b8fb0c04345b76e88af7ad07bf9"
  }, {
    "url": "pwa-512x512.png",
    "revision": "e0e240c01474989f5729a02006196e9e"
  }, {
    "url": "pwa-maskable-512x512.png",
    "revision": "867566dd24cc439d02c23acfef2afdef"
  }, {
    "url": "manifest.webmanifest",
    "revision": "f9602b22970febbf26bc9f4d205d6373"
  }], {});
  workbox.cleanupOutdatedCaches();
  workbox.registerRoute(new workbox.NavigationRoute(workbox.createHandlerBoundToURL("index.html"), {
    denylist: [/^\/api\//]
  }));

}));
