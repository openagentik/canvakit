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
      .chapter { width: 100%; height: 100%; display: flex; flex-direction: column; align-items: flex-start; justify-content: center; padding: 6vw; }
      .chapter__index { font-size: 2vw; font-weight: 700; color: {{$design.colors.accent}}; margin: 0 0 1vw; letter-spacing: 0.1em; }
      .chapter__kicker { font-size: 1.6vw; font-weight: 600; opacity: 0.7; margin: 0 0 0.6vw; text-transform: uppercase; letter-spacing: 0.08em; }
      .chapter__title { font-size: 5vw; font-weight: 800; margin: 0; }
    </style>
  </head>
  <body>
    <div class="chapter">
      <p class="chapter__index">{{index}}</p>
      {{#kicker}}<p class="chapter__kicker">{{kicker}}</p>{{/kicker}}
      <h1 class="chapter__title">{{title}}</h1>
    </div>
  </body>
</html>
