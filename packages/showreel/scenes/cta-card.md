---
template: true
aliases: [cta]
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
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      }
      .cta-card { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; background: #0a0a0f; }
      .cta-card__box { text-align: center; color: #ffffff; }
      .cta-card h1 { font-size: 5vw; font-weight: 700; margin: 0 0 1.5vw; }
      .cta-card__cta { display: inline-block; padding: 1vw 3vw; border-radius: 999px; background: {{$design.colors.accent}}; font-size: 2vw; font-weight: 600; }
    </style>
  </head>
  <body>
    <div class="cta-card">
      <div class="cta-card__box">
        <h1>{{title}}</h1>
        {{#cta}}<div class="cta-card__cta">{{cta}}</div>{{/cta}}
      </div>
    </div>
  </body>
</html>
