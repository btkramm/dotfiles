return {
  'folke/zen-mode.nvim',

  keys = {
    {
      '<leader>z',
      function()
        vim.cmd('ZenMode')

        -- zen-mode overrides `fillchars` and removes the vertical separator.
        -- Set it again until this pull request adds an option:
        -- https://github.com/folke/zen-mode.nvim/pull/170
        vim.cmd(':set fillchars+=vert:│')
      end,
      desc = 'ZenMode - Toggle',
    },
  },
}
