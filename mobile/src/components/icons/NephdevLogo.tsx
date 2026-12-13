import Svg, { Path } from 'react-native-svg'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'

type Props = {
  size?: number
  color?: string
}

export function NephdevLogo({ size = 24, color: colorProp }: Props) {
  const colors = useMobileColors()
  const color = colorProp ?? colors.textPrimary
  return (
    <Svg width={size} height={size} viewBox="80 80 352 352">
      <Path
        d="M128 384 V128 L384 384 V128"
        fill="none"
        stroke={color}
        strokeWidth={64}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  )
}
