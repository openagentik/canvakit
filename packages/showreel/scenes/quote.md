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
      .quote { width: 100%; height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; padding: 6vw; }
      .quote__mark { font-size: 6vw; color: {{$design.colors.accent}}; line-height: 1; margin: 0 0 1vw; }
      .quote__text { font-size: 3.2vw; font-weight: 600; line-height: 1.3; margin: 0; max-width: 70vw; }
      .quote__author { font-size: 1.8vw; font-weight: 700; margin: 2.5vw 0 0; }
      .quote__role { font-size: 1.4vw; opacity: 0.7; margin: 0.4vw 0 0; }
    </style>
  </head>
  <body>
    <div class="quote">
      <p class="quote__mark">&ldquo;</p>
      <p class="quote__text">{{quote}}</p>
      <p class="quote__author">{{author}}</p>
      {{#role}}<p class="quote__role">{{role}}</p>{{/role}}
    </div>
  </body>
</html>
