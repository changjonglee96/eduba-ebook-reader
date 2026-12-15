import QuickLookThumbnailing
import CoreText

final class Thumbnail: QLThumbnailProvider {
    override func provideThumbnail(for request:QLFileThumbnailRequest, _ handler:@escaping (QLThumbnailReply?,Error?)->Void){
        do {
            let book=try QuickBook(request.fileURL,thumbnail:true)
            let ratio=book.cover.map{CGFloat($0.width)/CGFloat($0.height)} ?? 0.70
            let maxSize=request.maximumSize
            let height=min(maxSize.height,maxSize.width/ratio)
            let size=CGSize(width:height*ratio,height:height)
            let reply=QLThumbnailReply(contextSize:size,drawing:{ ctx in
                // Core Graphics replies draw in pixels, while the request
                // and contextSize are in points. Respect the actual CTM.
                let clip=ctx.boundingBoxOfClipPath
                guard !clip.isEmpty, size.width>0, size.height>0 else {return false}
                ctx.translateBy(x:clip.minX,y:clip.minY)
                ctx.scaleBy(x:clip.width/size.width,y:clip.height/size.height)
                let rect=CGRect(origin:.zero,size:size)
                if let image=book.cover {
                    ctx.interpolationQuality = .high
                    ctx.draw(image,in:rect)
                } else {
                    ctx.setFillColor(red:0.19,green:0.30,blue:0.28,alpha:1)
                    ctx.fill(rect)
                    ctx.setFillColor(red:0.92,green:0.81,blue:0.62,alpha:1)
                    ctx.fill(CGRect(x:size.width*0.07,y:0,width:size.width*0.015,height:height))
                    let title=NSAttributedString(string:String(book.title.prefix(120)),attributes:[
                        NSAttributedString.Key(kCTFontAttributeName as String):CTFontCreateWithName("Georgia" as CFString,height*0.078,nil),
                        NSAttributedString.Key(kCTForegroundColorAttributeName as String):CGColor(gray:1,alpha:1)])
                    let setter=CTFramesetterCreateWithAttributedString(title)
                    let path=CGPath(rect:rect.insetBy(dx:size.width*0.14,dy:height*0.19),transform:nil)
                    CTFrameDraw(CTFramesetterCreateFrame(setter,CFRangeMake(0,0),path,nil),ctx)
                }
                return true
            })
            handler(reply,nil)
        } catch {handler(nil,error)}
    }
}
