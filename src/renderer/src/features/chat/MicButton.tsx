import { Mic, MicOff } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useASRStore } from '@/features/speech/asrStore'
import { Waveform } from './Waveform'
import { cn } from '@/lib/utils'

export function MicButton() {
  const running = useASRStore((s) => s.running)
  const applying = useASRStore((s) => s.applying)
  const error = useASRStore((s) => s.error)
  const start = useASRStore((s) => s.start)
  const stop = useASRStore((s) => s.stop)

  async function toggle(): Promise<void> {
    if (running || applying) {
      await stop()
    } else {
      await start()
    }
  }

  return (
    <div className="flex items-center gap-2">
      {running && <Waveform />}
      <div className="relative">
        <Button
          variant={running ? 'default' : 'ghost'}
          size="icon"
          onClick={toggle}
          title={error || (applying ? '正在应用语音设置，点击可停止' : running ? '停止语音输入' : '语音输入')}
          className={cn(
            'size-9 shrink-0 rounded-full text-muted-foreground hover:text-foreground',
            running && 'bg-foreground text-background hover:bg-foreground/90 hover:text-background',
            error && 'text-destructive',
          )}
        >
          {running ? <Mic className="size-4" /> : <MicOff className="size-4" />}
        </Button>
        {error && (
          <div className="absolute bottom-full left-1/2 mb-1 -translate-x-1/2 whitespace-nowrap rounded bg-destructive px-2 py-1 text-xs text-destructive-foreground shadow">
            {error}
          </div>
        )}
      </div>
    </div>
  )
}
