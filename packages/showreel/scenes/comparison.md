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
      .comparison { width: 100%; height: 100%; display: flex; flex-direction: column; padding: 4vw; gap: 2vw; }
      .comparison h1 { font-size: 3vw; font-weight: 700; margin: 0; text-align: center; }
      .comparison__row { flex: 1; display: flex; gap: 2vw; }
      .comparison__col { flex: 1; display: flex; flex-direction: column; padding: 2.4vw; border-radius: 1vw; background: #14141c; }
      .comparison__col--right { border: 1px solid {{$design.colors.accent}}; }
      .comparison__col h2 { font-size: 1.8vw; font-weight: 700; margin: 0 0 1.4vw; opacity: 0.8; }
      .comparison__col p { font-size: 1.8vw; font-weight: 500; line-height: 1.4; margin: 0; }
    </style>
  </head>
  <body>
    <div class="comparison">
      <h1>{{title}}</h1>
      <div class="comparison__row">
        <div class="comparison__col">
          <h2>{{leftTitle}}</h2>
          <p>{{left}}</p>
        </div>
        <div class="comparison__col comparison__col--right">
          <h2>{{rightTitle}}</h2>
          <p>{{right}}</p>
        </div>
      </div>
    </div>
  </body>
</html>
