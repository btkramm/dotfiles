local preview = require('preview')

local VIEWER = os.getenv('HOME') .. '/personal/dotfiles/scripts/image/image-view.sh'

rex.action({
  name = 'image_preview',
  title = 'Preview Image',
  description = 'Show an image file in a floating pane.',
  keywords = 'image picture photo screenshot preview',
  args = { file = 'string' },
  run = function(ctx, args)
    preview.open(ctx, VIEWER, args.file)
  end,
})
