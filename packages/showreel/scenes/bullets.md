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
      .bullets { width: 100%; height: 100%; display: flex; flex-direction: column; justify-content: center; padding: 6vw; }
      .bullets h1 { font-size: 3.6vw; font-weight: 700; margin: 0 0 3vw; color: {{$design.colors.accent}}; }
      .bullets ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 1.6vw; }
      .bullets li { font-size: 2.2vw; font-weight: 500; padding-left: 2vw; position: relative; }
      .bullets li::before { content: "—"; position: absolute; left: 0; color: {{$design.colors.accent}}; }
    </style>
  </head>
  <body>
    <div class="bullets">
      <h1>{{title}}</h1>
      <ul>
        {{#bullets}}<li>{{.}}</li>{{/bullets}}
      </ul>
    </div>
  </body>
</html>
