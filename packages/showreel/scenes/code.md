---
template: true
---
<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <style>
      * { box-sizing: border-box; }
      html, body {
        margin: 0;
        padding: 0;
        width: 100vw;
        height: 100vh;
        overflow: hidden;
        font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        background: #0a0a0f;
        color: #e6e6f0;
      }
      .code { width: 100%; height: 100%; display: flex; flex-direction: column; justify-content: center; padding: 5vw; gap: 2vw; }
      .code__header { display: flex; align-items: baseline; gap: 1.2vw; }
      .code__title { font-size: 2.4vw; font-weight: 700; margin: 0; }
      .code__lang { font-size: 1.3vw; font-weight: 600; color: {{$design.colors.accent}}; text-transform: uppercase; letter-spacing: 0.08em; }
      .code__card { background: #14141c; border: 1px solid rgba(230, 230, 240, 0.12); border-radius: 1vw; padding: 2.4vw; overflow: hidden; }
      .code__card pre { margin: 0; font-family: "SFMono-Regular", Menlo, Consolas, monospace; font-size: 1.6vw; line-height: 1.5; white-space: pre-wrap; word-break: break-word; }
    </style>
  </head>
  <body>
    <div class="code">
      <div class="code__header">
        <h1 class="code__title">{{title}}</h1>
        {{#lang}}<span class="code__lang">{{lang}}</span>{{/lang}}
      </div>
      <div class="code__card"><pre>{{code}}</pre></div>
    </div>
  </body>
</html>
