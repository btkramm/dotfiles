local preview = require('preview')

local VIEWER = os.getenv('HOME') .. '/personal/dotfiles/scripts/mermaid/mermaid-view.sh'

rex.action({
  name = 'mermaid_preview',
  title = 'Preview Mermaid Diagram',
  description = 'Render a Mermaid file and show it in a floating pane.',
  keywords = 'mermaid diagram preview render image',
  args = { file = 'string' },
  run = function(ctx, args)
    preview.open(ctx, VIEWER, args.file)
  end,
})
