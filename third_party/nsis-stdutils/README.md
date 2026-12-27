# NSIS StdUtils plug-in

The Windows NSIS installer uses the x86 Unicode `StdUtils.dll` to rotate the
installer preview slides. The binary is from electron-builder's pinned
`nsis-resources-3.4.1` bundle (`plugins/x86-unicode/StdUtils.dll`).

- Upstream project: https://github.com/lordmulder/stdutils
- Copyright: LoRd_MuldeR, 2004–2018
- License: GNU LGPL 2.1 or later; see [LICENSE](LICENSE)
- SHA-256: `B72E9013A6204E9F01076DC38DABBF30870D44DFC66962ADBF73619D4331601E`

Electron Builder registers its pinned NSIS resources during production builds.
The standalone installer integration test registers this repository copy so it
can compile the showcase macros without depending on Electron Builder's cache.
The installer includes the LGPL text beside Rearvy's other license notices.
