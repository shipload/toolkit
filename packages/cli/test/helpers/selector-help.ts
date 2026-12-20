const name = process.argv[2]
const command = await import(`../../src/commands/action/${name}`)
await command.SUBCOMMAND.build({entityType: 'ship', entityId: 1n}).parseAsync(['--help'], {
    from: 'user',
})
