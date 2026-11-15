import {test,expect} from '@playwright/test'
import {isBlockEquation,equationHTML} from '../web/src/equationMath'
import {inlineEquation,displayEquation} from '../web/src/equationMarkdown'
test('source equation display classification and KaTeX display style keep fractions, tags and invalid source distinct',()=>{
 for(const source of ['x\ny','x\\tag{A}','\\begin{equation}x=1\\end{equation}','\\begin\n{align}x&=1\\end{align}'])expect(isBlockEquation(source)).toBe(true);expect(isBlockEquation('\\begin{aligned}x&=1\\end{aligned}')).toBe(false);expect(equationHTML('\\frac{1}{2}')).toContain('mfrac');expect(equationHTML('\\begin{equation}x=1\\end{equation}')).toContain('eqn-num');expect(equationHTML('\\notARealCommand{x}')).toBeNull();expect(equationHTML('')).toBeNull();expect(equationHTML('\\href{javascript:alert(1)}{bad}')).not.toContain('href="javascript:')
})
test('source Markdown equations honor whitespace boundaries, money exclusions, punctuation and display blocks',()=>{
 expect(inlineEquation('$x+1$ next',' ')).toEqual({raw:'$x+1$',latex:'x+1'});expect(inlineEquation('$5$',' ')).toBeNull();expect(inlineEquation('$ x$',' ')).toBeNull();expect(inlineEquation('$x$next',' ')).toBeNull();expect(inlineEquation('$x$。',' ')).not.toBeNull();expect(inlineEquation('$x$','a')).toBeNull();expect(inlineEquation('$$5$$',' ')).toEqual({raw:'$$5$$',latex:'5'});expect(displayEquation('$$\nx=1\ny=2\n$$\nnext')?.latex).toBe('x=1\ny=2');expect(displayEquation('$$x$$\nnext')?.raw).toBe('$$x$$\n');expect(displayEquation('$$\nx')).toBeNull()
})
