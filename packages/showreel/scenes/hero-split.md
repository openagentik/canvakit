---
template: true
aliases: [hero]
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
      .hero-split { display: flex; width: 100%; height: 100%; }
      .hero-split__panel { flex: 1; display: flex; align-items: center; justify-content: center; padding: 4vw; }
      .hero-split__panel--accent { background: {{$design.colors.accent}}; color: #ffffff; }
      .hero-split__panel--dark { background: #0a0a0f; color: #e6e6f0; }
      .hero-split h1 { font-size: 4vw; font-weight: 700; margin: 0; }
      .hero-split p { font-size: 2vw; margin: 0; }
    </style>
  </head>
  <body>
    <div class="hero-split">
      <div class="hero-split__panel hero-split__panel--accent"><h1>{{title}}</h1></div>
      <div class="hero-split__panel hero-split__panel--dark"><p>{{subtitle}}</p></div>
    </div>
  </body>
</html>
