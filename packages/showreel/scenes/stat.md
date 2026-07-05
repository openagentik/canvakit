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
      .stat { width: 100%; height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; }
      .stat__value { font-size: 12vw; font-weight: 800; line-height: 1; margin: 0; color: {{$design.colors.accent}}; }
      .stat__label { font-size: 2.4vw; font-weight: 600; margin: 1.5vw 0 0; letter-spacing: 0.02em; }
      .stat__caption { font-size: 1.4vw; opacity: 0.7; margin: 1vw 0 0; }
    </style>
  </head>
  <body>
    <div class="stat">
      <p class="stat__value">{{value}}</p>
      <p class="stat__label">{{label}}</p>
      {{#caption}}<p class="stat__caption">{{caption}}</p>{{/caption}}
    </div>
  </body>
</html>
