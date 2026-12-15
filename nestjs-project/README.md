<p align="center">
  <a href="http://nestjs.com/" target="blank"><img src="https://nestjs.com/img/logo-small.svg" width="120" alt="Nest Logo" /></a>
</p>

[circleci-image]: https://img.shields.io/circleci/build/github/nestjs/nest/master?token=abc123def456
[circleci-url]: https://circleci.com/gh/nestjs/nest

  <p align="center">A progressive <a href="http://nodejs.org" target="_blank">Node.js</a> framework for building efficient and scalable server-side applications.</p>
    <p align="center">
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/v/@nestjs/core.svg" alt="NPM Version" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/l/@nestjs/core.svg" alt="Package License" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/dm/@nestjs/common.svg" alt="NPM Downloads" /></a>
<a href="https://circleci.com/gh/nestjs/nest" target="_blank"><img src="https://img.shields.io/circleci/build/github/nestjs/nest/master" alt="CircleCI" /></a>
<a href="https://discord.gg/G7Qnnhy" target="_blank"><img src="https://img.shields.io/badge/discord-online-brightgreen.svg" alt="Discord"/></a>
<a href="https://opencollective.com/nest#backer" target="_blank"><img src="https://opencollective.com/nest/backers/badge.svg" alt="Backers on Open Collective" /></a>
<a href="https://opencollective.com/nest#sponsor" target="_blank"><img src="https://opencollective.com/nest/sponsors/badge.svg" alt="Sponsors on Open Collective" /></a>
  <a href="https://paypal.me/kamilmysliwiec" target="_blank"><img src="https://img.shields.io/badge/Donate-PayPal-ff3f59.svg" alt="Donate us"/></a>
    <a href="https://opencollective.com/nest#sponsor"  target="_blank"><img src="https://img.shields.io/badge/Support%20us-Open%20Collective-41B883.svg" alt="Support us"></a>
  <a href="https://twitter.com/nestframework" target="_blank"><img src="https://img.shields.io/twitter/follow/nestframework.svg?style=social&label=Follow" alt="Follow us on Twitter"></a>
</p>
  <!--[![Backers on Open Collective](https://opencollective.com/nest/backers/badge.svg)](https://opencollective.com/nest#backer)
  [![Sponsors on Open Collective](https://opencollective.com/nest/sponsors/badge.svg)](https://opencollective.com/nest#sponsor)-->

## Description

[Nest](https://github.com/nestjs/nest) framework TypeScript starter repository.

## Videos: upload and playback

Video bytes never go through the API. The API hands out short-lived presigned URLs, and the client
talks to object storage (MinIO in development) directly. The `video-worker` process extracts the
metadata and a thumbnail with FFmpeg after the upload. The full contract is in `openapi.json` and at
`/api/docs` when Swagger is enabled.

### Upload flow (authenticated)

1. **Start** — `POST /videos` with `{ filename, size, content_type, title? }`. Creates a `draft` in
   the caller's channel and returns its public `id` plus the part plan: `part_size` and `part_count`.
   Files up to 10 GiB.
2. **Sign parts** — `POST /videos/{id}/upload/parts` with `{ part_numbers: [1, 2, ...] }`. Returns
   one presigned `PUT` URL per part (valid for `UPLOAD_PART_URL_TTL_SECONDS`). Sign in batches as
   the upload progresses; every call also keeps the draft alive.
3. **Upload parts** — `PUT` each part (bytes `(n-1) * part_size` up to `n * part_size`) straight
   to its URL, with a fixed `Content-Length`. Keep the `ETag` response header of each part.
4. **Resume** — after an interruption, `GET /videos/{id}/upload/parts` lists the parts already
   stored (`part_number`, `etag`, `size`); sign and send only the missing ones.
5. **Complete** — `POST /videos/{id}/upload/complete` with `{ parts: [{ part_number, etag }] }` for
   every part `1..part_count`. Answers `202` with `status: "processing"`; repeating the call is safe.
6. **Follow processing** — `GET /videos/{id}/status` (owner only) moves to `ready`, or to `failed`
   with a `failure_reason`. A `PROCESSING_FAILED` video can be retried with
   `POST /videos/{id}/reprocess`; permanent failures cannot.

Drafts with no upload activity for `STALE_DRAFT_THRESHOLD_DAYS` (7 by default) are deleted along
with their partial upload.

### Watching (anonymous)

Only `ready` videos are visible: any other status answers `404 VIDEO_NOT_FOUND` to everyone,
including the owner.

- `GET /videos/{id}` — public metadata and a presigned `thumbnail_url`.
- `GET /videos/{id}/playback-url` — presigned URL of the original for the player (HTTP Range).
- `GET /videos/{id}/download-url` — presigned URL that downloads the file under its original name.

Media URLs expire after `MEDIA_URL_TTL_SECONDS` (900 by default).

### Accepted formats

| Container | Extensions | `content_type` |
|-----------|------------|----------------|
| MP4 | `.mp4`, `.m4v` | `video/mp4` |
| QuickTime | `.mov` | `video/quicktime` |
| WebM | `.webm` | `video/webm` |

The extension and `content_type` must match, or `POST /videos` answers `415 UNSUPPORTED_FORMAT`.
After the upload, the worker also checks the streams: video in H.264, VP8, VP9 or AV1; audio in AAC,
MP3, Opus, Vorbis, or no audio.

**HEVC (H.265) is not supported.** An HEVC file passes the upload checks (the container is MP4 or
MOV), but processing fails with `UNSUPPORTED_CODEC`, because browsers cannot play it reliably.
Convert it to H.264 or AV1 first, e.g.
`ffmpeg -i input.mov -c:v libx264 -c:a aac output.mp4`.

## Project setup

```bash
$ npm install
```

## Compile and run the project

```bash
# development
$ npm run start

# watch mode
$ npm run start:dev

# production mode
$ npm run start:prod
```

## Run tests

```bash
# unit tests
$ npm run test

# e2e tests
$ npm run test:e2e

# test coverage
$ npm run test:cov
```

## Deployment

When you're ready to deploy your NestJS application to production, there are some key steps you can take to ensure it runs as efficiently as possible. Check out the [deployment documentation](https://docs.nestjs.com/deployment) for more information.

If you are looking for a cloud-based platform to deploy your NestJS application, check out [Mau](https://mau.nestjs.com), our official platform for deploying NestJS applications on AWS. Mau makes deployment straightforward and fast, requiring just a few simple steps:

```bash
$ npm install -g @nestjs/mau
$ mau deploy
```

With Mau, you can deploy your application in just a few clicks, allowing you to focus on building features rather than managing infrastructure.

## Resources

Check out a few resources that may come in handy when working with NestJS:

- Visit the [NestJS Documentation](https://docs.nestjs.com) to learn more about the framework.
- For questions and support, please visit our [Discord channel](https://discord.gg/G7Qnnhy).
- To dive deeper and get more hands-on experience, check out our official video [courses](https://courses.nestjs.com/).
- Deploy your application to AWS with the help of [NestJS Mau](https://mau.nestjs.com) in just a few clicks.
- Visualize your application graph and interact with the NestJS application in real-time using [NestJS Devtools](https://devtools.nestjs.com).
- Need help with your project (part-time to full-time)? Check out our official [enterprise support](https://enterprise.nestjs.com).
- To stay in the loop and get updates, follow us on [X](https://x.com/nestframework) and [LinkedIn](https://linkedin.com/company/nestjs).
- Looking for a job, or have a job to offer? Check out our official [Jobs board](https://jobs.nestjs.com).

## Support

Nest is an MIT-licensed open source project. It can grow thanks to the sponsors and support by the amazing backers. If you'd like to join them, please [read more here](https://docs.nestjs.com/support).

## Stay in touch

- Author - [Kamil Myśliwiec](https://twitter.com/kammysliwiec)
- Website - [https://nestjs.com](https://nestjs.com/)
- Twitter - [@nestframework](https://twitter.com/nestframework)

## License

Nest is [MIT licensed](https://github.com/nestjs/nest/blob/master/LICENSE).
