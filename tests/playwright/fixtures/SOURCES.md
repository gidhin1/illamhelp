# Playwright Media Fixtures

These files are synthetic or public test inputs for local upload, browser and capacity checks. They contain no real member documents.

- [verification-document.png](verification-document.png) is a 68-byte, single-pixel PNG for the file picker, private verification and [Bruno](../../../bruno/README.md). Keep the embedded manual request and ticket checksum in sync. It tests file transfer, not identity authenticity.

- `service-proof-sink.png`
  - Source: Generated with Codex image generation for this project.
  - Prompt: Realistic household service proof photo, repaired kitchen sink pipe and faucet area, small toolkit nearby, no people, no text, no logos, no documents.

- `commons-plumbing-valve.jpg`
  - Source: Wikimedia Commons.
  - File: `Kitchen renovation new plumbing valve beneath kitchen sink with teflon tape.JPG`
  - URL: https://commons.wikimedia.org/wiki/File:Kitchen_renovation_new_plumbing_valve_beneath_kitchen_sink_with_teflon_tape.JPG
  - License metadata observed from Commons API: CC0.

- `commons-plumber-under-sink.jpg`
  - Source: Wikimedia Commons.
  - File: `Plumber under kitchen sink.jpg`
  - URL: https://commons.wikimedia.org/wiki/File:Plumber_under_kitchen_sink.jpg
  - License metadata observed from Commons API: CC BY 2.0, artist MoToMo.

- `service-proof-video.mp4`
  - Source: W3Schools HTML video sample, Big Buck Bunny clip.
  - URL: https://www.w3schools.com/html/mov_bbb.mp4
  - License note: Big Buck Bunny is an open movie released by Blender Foundation under Creative Commons Attribution licenses.

- `sample-video-640x360.mp4`
  - Source: FileSamples public sample MP4.
  - URL: https://filesamples.com/samples/video/mp4/sample_640x360.mp4
  - Used for upload parsing, thumbnail selection and the [local capacity workload](../../capacity/marketplace.py).
